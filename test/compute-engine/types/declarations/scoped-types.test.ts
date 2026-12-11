import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { typeToDedupKey } from '../../../../src/common/type/serialize';
import type { TypeReference } from '../../../../src/common/type/types';
import { sumVariantInfo } from '../../../../src/compute-engine/sum-representation';
import {
  enterRecord,
  recordKey,
  recordOfKey,
  recordsOfName,
  type ScopedRecord,
} from '../../../../src/compute-engine/scoped-registry';
import {
  heldEdges,
  protocolEdges,
} from '../../../../src/compute-engine/conformance-store';
import {
  protocolsWithMember,
  syncProtocolDispatchers,
} from '../../../../src/compute-engine/engine-protocols';

// A type and a protocol are declared once per scope; a declaration in an
// inner scope shadows the outer one for that scope and its descendants
// (rule R2 of `docs/plans/2026-11-30-scoped-types-and-protocols.md`).

/** The codes of the error values and the diagnostics of one program. */
function run(ce: ComputeEngine, source: string): string[] {
  const r = executeEpsil(ce, source);
  const codes = r.diagnostics.map((d) => String(d.code ?? d.message));
  const value = r.value?.toString() ?? '';
  const m = /ErrorCode\("([a-z-]+)"/.exec(value);
  if (m !== null) codes.push(m[1]);
  return codes;
}

function record(ce: ComputeEngine, name: string): TypeReference {
  return ce.type(name).type as TypeReference;
}

describe('R2: A NAME IS DECLARED ONCE PER SCOPE', () => {
  test('a later program in the same scope cannot declare a type again', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'type Point = tuple<x: real, y: real>')).toEqual([]);
    const first = record(ce, 'Point');
    expect(run(ce, 'type Point = tuple<x: real>')).toContain(
      'type-redefinition'
    );
    expect(record(ce, 'Point')).toBe(first);
    expect(ce.type('tuple<x: real, y: real>').matches(first.def!)).toBe(true);
  });

  test('a later program in the same pushed scope cannot declare it again', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    expect(run(ce, 'type Cell = integer')).toEqual([]);
    expect(run(ce, 'type Cell = string')).toContain('type-redefinition');
    ce.popScope();
  });

  test('a later program in the same scope cannot declare a protocol again', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'protocol Marker {}')).toEqual([]);
    expect(run(ce, 'protocol Marker {}')).toContain('protocol-redefinition');
  });

  test('the host cannot declare a type twice at the root', () => {
    const ce = new ComputeEngine();
    ce.declareType('Twice', 'integer');
    expect(() => ce.declareType('Twice', 'integer')).toThrow(
      /already defined/
    );
    expect(() => ce.declareProtocol('TwiceP', {})).not.toThrow();
    expect(() => ce.declareProtocol('TwiceP', {})).toThrow(/already declared/);
  });
});

describe('R2: SHADOWING', () => {
  test('a pushed scope shadows a type; the outer record is back after pop', () => {
    const ce = new ComputeEngine();
    run(ce, 'type Point = tuple<x: real, y: real>');
    const outer = record(ce, 'Point');
    ce.pushScope();
    expect(run(ce, 'type Point = tuple<label: string>')).toEqual([]);
    const inner = record(ce, 'Point');
    expect(inner).not.toBe(outer);
    // The static pre-pass of the program changes no serial: the run gives
    // the record the key it would have had without it.
    expect(inner.key).toBe('Point#2');
    expect(outer.key).toBeUndefined();
    // The constructor of the scope builds the record of the scope.
    expect(executeEpsil(ce, 'Point("a")').value!.type.type).toBe(inner);
    ce.popScope();
    expect(record(ce, 'Point')).toBe(outer);
    expect(run(ce, 'Point(1, 2)')).toEqual([]);
  });

  test('a pushed scope shadows a protocol; the outer record is back after pop', () => {
    const ce = new ComputeEngine();
    run(ce, 'protocol Marker {}');
    const outer = ce._protocolRegistry.Marker;
    ce.pushScope();
    expect(run(ce, 'protocol Marker {}')).toEqual([]);
    const inner = ce._protocolRegistry.Marker;
    expect(inner).not.toBe(outer);
    expect(inner.key).toBe('Marker#2');
    ce.popScope();
    // The table keeps the most recent record; code at the root reads its own.
    expect(run(ce, 'type integer is Marker')).toEqual([]);
    expect(outer.conformances.map((c) => c.targetKey)).toEqual(['integer']);
    expect(inner.conformances).toEqual([]);
  });

  test('a sibling scope does not see the declarations of another', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    expect(run(ce, 'type Sibling = integer\nprotocol SiblingP {}')).toEqual(
      []
    );
    ce.popScope();
    ce.pushScope();
    expect(() => ce.type('Sibling')).toThrow(/Unknown type/);
    expect(run(ce, 'type integer is SiblingP')).not.toEqual([]);
    // …and may declare the name again, as a record of its own.
    expect(run(ce, 'type Sibling = string')).toEqual([]);
    expect(record(ce, 'Sibling').key).toBe('Sibling#2');
    ce.popScope();
    expect(() => ce.type('Sibling')).toThrow(/Unknown type/);
  });

  test('C2: a reference keeps the record it resolved', () => {
    const ce = new ComputeEngine();
    run(ce, 'type Point = tuple<x: real, y: real>\ntype Line = tuple<a: Point>');
    const outer = record(ce, 'Point');
    ce.pushScope();
    run(ce, 'type Point = tuple<label: string>');
    const line = record(ce, 'Line');
    const field = (line.def as { elements: { type: TypeReference }[] })
      .elements[0].type;
    expect(field).toBe(outer);
    expect(ce.type('Line').matches('tuple<a: tuple<x: real, y: real>>')).toBe(
      false
    );
    ce.popScope();
  });

  test('C3: a value keeps its record after its scope is popped, and prints by name', () => {
    const ce = new ComputeEngine();
    run(ce, 'type Point = tuple<x: real, y: real>');
    ce.pushScope();
    run(ce, 'type Point = tuple<label: string>\nlet q = Point("a")');
    const q = ce.box('q').evaluate();
    const inner = record(ce, 'Point');
    ce.popScope();
    expect(q.type.type).toBe(inner);
    expect(q.type.toString()).toBe('Point');
    expect(q.toString()).toBe('Point("a")');
  });

  test('two records of one name do not merge in subtyping or in keys', () => {
    const ce = new ComputeEngine();
    run(ce, 'type Point = tuple<x: real, y: real>');
    const outer = record(ce, 'Point');
    ce.pushScope();
    run(ce, 'type Point = tuple<x: real, y: real>');
    const inner = record(ce, 'Point');
    ce.popScope();
    expect(ce.type(outer).matches(ce.type(inner))).toBe(false);
    expect(ce.type(inner).matches(ce.type(outer))).toBe(false);
    expect(typeToDedupKey(outer)).toBe('Point');
    expect(typeToDedupKey(inner)).toBe('Point#2');
    const union = ce.type({ kind: 'union', types: [outer, inner] });
    expect((union.type as { types?: unknown[] }).types?.length).toBe(2);
    // Display prints the name.
    expect(ce.type(inner).toString()).toBe('Point');
  });
});

describe('T1: A KEPT SCOPE RE-ENTERED', () => {
  test('types, protocols and conformances of a popped scope resolve and dispatch after re-entry', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    const cell = ce.context.lexicalScope;
    expect(
      run(
        ce,
        'protocol Area {\n  function area(self: Self) -> real\n}\n' +
          'type Square = tuple<side: real> is Area {\n' +
          '  function area(self: Self) -> real { self.side * self.side }\n' +
          '}'
      )
    ).toEqual([]);
    ce.popScope();
    expect(() => ce.type('Square')).toThrow(/Unknown type/);

    // A kept run (a timer tick, an event handler) re-enters the cell scope.
    ce.pushScope(cell);
    expect(ce.type('Square').toString()).toBe('Square');
    const r = executeEpsil(ce, 'Square(3).area()');
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('9');
    expect(ce._typeResolver.conformsTo!(ce.type('Square').type, 'Area')).toBe(
      true
    );
    ce.popScope();
  });
});

// Text that a declaration stores is read through the table of the names its
// program resolved (section 3.3 of
// `docs/plans/2026-11-30-scoped-types-and-protocols.md`): a name shadowed in
// an inner scope after the declaration does not change what the text names
// (C2).
describe('C2: STORED TEXT KEEPS THE RECORDS IT NAMED', () => {
  test('a typed function literal, called in a scope that shadows its parameter type', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'type Unit = tuple<u: real>\nfunction twice(x: Unit) -> Unit { Unit(2 * x.u) }\nlet u = Unit(4)'
      )
    ).toEqual([]);
    ce.pushScope();
    expect(run(ce, 'type Unit = string')).toEqual([]);
    const r = executeEpsil(ce, 'twice(u)');
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('Unit(8)');
    ce.popScope();
  });

  test('a protocol requirement and its implementation, called in a scope that shadows a type they name', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'type Unit = tuple<u: real>\n' +
          'protocol Make {\n  function make(self: Self, x: Unit) -> Unit\n}\n' +
          'type Box = tuple<b: real> is Make {\n' +
          '  function make(self: Self, x: Unit) -> Unit { Unit(self.b + x.u) }\n' +
          '}\n' +
          'let u = Unit(1)'
      )
    ).toEqual([]);
    ce.pushScope();
    expect(run(ce, 'type Unit = string')).toEqual([]);
    for (const call of ['Box(2).make(u)', 'Make.make(Box(2), u)']) {
      const r = executeEpsil(ce, call);
      expect(r.diagnostics).toEqual([]);
      expect(r.value?.toString()).toBe('Unit(3)');
    }
    ce.popScope();
  });

  test('a closure stored under a signature that names a type of an inner scope', () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'h', ['Function', ['Function', 1, 'z'], 'n']]).evaluate();
    const closure = ce.box(['h', 1]).evaluate();
    ce.pushScope();
    ce.declareType('meter', 'real', { alias: true });
    ce.declare('q', { type: '(T) -> meter where T', value: closure });
    expect(ce.box('q').value!.isValid).toBe(true);
    expect(ce.box(['q', 0]).evaluate().json).toEqual(1);
    ce.popScope();
  });

  test('the parents of a protocol are the records they named', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol P {\n  function f(self: Self) -> real\n}\n' +
          'protocol Q extends P {\n  function g(self: Self) -> real\n}'
      )
    ).toEqual([]);
    ce.pushScope();
    // The inner `P` declares `g`, as the outer `Q` does: the closure of `Q`
    // holds the outer `P`, so `R` sees no member declared twice.
    expect(
      run(
        ce,
        'protocol P {\n  function g(self: Self) -> real\n}\n' +
          'protocol R extends Q {\n  function h(self: Self) -> real\n}'
      )
    ).toEqual([]);
    ce.popScope();

    // The inner `P` extends the outer `Q`, which extends the outer `P`: two
    // protocols of one name, not a cycle.
    ce.pushScope();
    expect(
      run(ce, 'protocol P extends Q {\n  function k(self: Self) -> real\n}')
    ).toEqual([]);
    ce.popScope();
  });
});

describe('SUM TYPES OF ONE NAME', () => {
  test('a shadowing sum and the outer sum do not share their variant information', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'type shape = circle(real, real) | dot')).toEqual([]);
    const outerCircle = record(ce, 'circle');
    const outerSum = record(ce, 'shape');
    expect(sumVariantInfo(ce, outerCircle)).toMatchObject({
      sum: 'shape',
      arity: 2,
    });
    ce.pushScope();
    expect(run(ce, 'type shape = circle(string) | square(real)')).toEqual([]);
    const innerCircle = record(ce, 'circle');
    expect(innerCircle).not.toBe(outerCircle);
    expect(outerCircle._sumOf).toBe('shape');
    expect(innerCircle._sumOf).toBe('shape#2');
    // Read in the inner scope, the outer variant is still a variant of the
    // outer sum, with its own arity.
    expect(sumVariantInfo(ce, outerCircle)).toMatchObject({
      sum: 'shape',
      arity: 2,
    });
    expect(sumVariantInfo(ce, innerCircle)).toMatchObject({
      sum: 'shape',
      arity: 1,
    });
    expect(record(ce, 'shape')).not.toBe(outerSum);
    ce.popScope();
  });
});

describe('THE TABLE OF THE RECORDS OF A NAME', () => {
  /** A record whose scope was collected: its weak reference is dead. */
  function collected(r: ScopedRecord): void {
    Object.defineProperty(r, '_scope', {
      value: { deref: () => undefined },
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }

  test('a record whose scope was collected leaves the list when a record is added; its key is never given again', () => {
    const table: Record<string, ScopedRecord> = {};
    const s1 = { parent: null };
    const s2 = { parent: null };
    const s3 = { parent: null };
    const a: ScopedRecord = { name: 'Point' };
    const b: ScopedRecord = { name: 'Point' };
    const c: ScopedRecord = { name: 'Point' };
    enterRecord(table, a, s1, 1, undefined);
    enterRecord(table, b, s2, 2, undefined);
    expect(recordKey(b)).toBe('Point#2');
    expect(recordsOfName(table.Point)).toEqual([b, a]);
    collected(a);
    enterRecord(table, c, s3, 3, undefined);
    expect(recordKey(c)).toBe('Point#3');
    expect(recordsOfName(table.Point)).toEqual([c, b]);
    // A value that holds the pruned record still finds it by its key.
    expect(recordOfKey(table, 'Point')).toBe(a);
    expect(recordOfKey(table, 'Point#2')).toBe(b);
    expect(recordOfKey(table, 'Point#3')).toBe(c);
  });
});

describe('F4: A MESSAGE PRINTS THE NAME, NOT THE KEY', () => {
  test('a message about a conformance of a shadowing type', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol Area {\n  function area(self: Self) -> real\n}\ntype Square = tuple<s: real>'
      )
    ).toEqual([]);
    ce.pushScope();
    const block =
      'type Square is Area {\n  function area(self: Self) -> real { self.s * self.s }\n}';
    const r = executeEpsil(
      ce,
      `type Square = tuple<s: real>\n${block}\n${block}`
    );
    expect(record(ce, 'Square').key).toBe('Square#2');
    const text = JSON.stringify([r.value?.toString(), r.diagnostics]);
    expect(text).toContain('protocol-implementation-duplicate');
    expect(text).toContain('`Square`');
    expect(text).not.toContain('Square#2');
    ce.popScope();
  });
});

// Conformances live on the record of their owner, and dispatch reads the
// protocols that the reading scope sees (section 4 of
// `docs/plans/2026-11-30-scoped-types-and-protocols.md`).
describe('R4: A PROGRAM DECLARES A CONFORMANCE FOR WHAT IT OWNS', () => {
  const P = 'protocol P {\n  function m(self: Self) -> real\n}';
  const IMPL = '{\n  function m(self: Self) -> real { 1 }\n}';

  test('a program that declares the type: the edge is on the type record', () => {
    const ce = new ComputeEngine();
    expect(run(ce, P)).toEqual([]);
    expect(run(ce, `type T = tuple<a: real> is P ${IMPL}`)).toEqual([]);
    const protocol = ce._protocolRegistry['P']!;
    expect(protocol.conformances).toEqual([]);
    expect(heldEdges(record(ce, 'T'), protocol).map((e) => e.targetKey)).toEqual(
      ['T']
    );
    expect(run(ce, 'm(T(2))')).toEqual([]);
  });

  test('a program that declares only the protocol: the edge is on the protocol record', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'type T = tuple<a: real>')).toEqual([]);
    ce.pushScope();
    expect(run(ce, `${P}\ntype T is P ${IMPL}\ntype string is P ${IMPL}`)).toEqual(
      []
    );
    const protocol = ce._protocolRegistry['P']!;
    expect(protocol.conformances.map((e) => e.targetKey)).toEqual([
      'T',
      'string',
    ]);
    expect(heldEdges(record(ce, 'T'), protocol)).toEqual([]);
    ce.popScope();
  });

  test('a type and a protocol declared at the root by other programs', () => {
    const ce = new ComputeEngine();
    expect(run(ce, P)).toEqual([]);
    expect(run(ce, 'type T = tuple<a: real>')).toEqual([]);
    ce.pushScope();
    expect(run(ce, `type T is P ${IMPL}\nm(T(1))`)).toEqual([]);
    ce.popScope();
  });

  test('a type and a protocol that another program of a pushed scope declares: refused', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    expect(run(ce, `${P}\ntype T = tuple<a: real>`)).toEqual([]);
    expect(run(ce, `type T is P ${IMPL}`)).toContain(
      'protocol-conformance-not-owned'
    );
    expect(protocolEdges(ce._protocolRegistry['P']!)).toEqual([]);
    expect(() =>
      ce.declareProtocolImplementation('T', 'P', {
        functions: { m: () => 1 },
      })
    ).toThrow(/protocol-conformance-not-owned/);
    ce.popScope();
  });
});

describe('R4: AN EDGE OF AN OUTER SCOPE IMPLEMENTED THROUGH AN EXTENDING PROTOCOL', () => {
  const P = 'protocol P {\n  function m(self: Self) -> real\n}';
  const Q = (n: number) =>
    `protocol Q extends P {}\ntype integer is Q {\n  function m(self: Self) -> real { ${n} }\n}`;
  const value = (ce: ComputeEngine, source: string) =>
    executeEpsil(ce, source).value?.toString();

  test('a pending edge of the root stays pending after the scope is popped', () => {
    const ce = new ComputeEngine();
    expect(run(ce, `${P}\ntype integer is P`).join()).toMatch(
      /protocol-implementation-pending/
    );
    const protocol = ce._protocolRegistry['P']!;
    const [edge] = protocol.conformances;
    ce.pushScope();
    expect(run(ce, Q(5))).toEqual([]);
    expect(value(ce, 'm(3)')).toBe('5');
    ce.popScope();
    expect(protocol.conformances).toEqual([edge]);
    expect(edge.pending).toBe(true);
    expect(edge.impl).toBeUndefined();
    expect(value(ce, 'm(3)')).toMatch(/protocol-implementation-missing/);
  });

  test('an implementation of the root is shadowed in the scope, and back after pop', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `${P}\ntype integer is P {\n  function m(self: Self) -> real { 1 }\n}`
      )
    ).toEqual([]);
    ce.pushScope();
    expect(run(ce, Q(5))).toEqual([]);
    expect(value(ce, 'm(3)')).toBe('5');
    ce.popScope();
    expect(value(ce, 'm(3)')).toBe('1');
  });

  test('a qualified call and a qualified property read the edges of the calling scope', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol P {\n  function m(self: Self) -> real\n  readonly k: real\n}\n' +
          'type integer is P {\n  function m(self: Self) -> real { 1 }\n  get k(self: Self) -> real { 2 }\n}\n' +
          'let x = 3\nlet f = P.m'
      )
    ).toEqual([]);
    const calls = ['P.m(3)', 'f(3)', 'x.(P.k)'];
    expect(calls.map((c) => value(ce, c))).toEqual(['1', '1', '2']);
    ce.pushScope();
    expect(
      run(
        ce,
        'protocol Q extends P {}\ntype integer is Q {\n  function m(self: Self) -> real { 5 }\n  get k(self: Self) -> real { 6 }\n}'
      )
    ).toEqual([]);
    expect(calls.map((c) => value(ce, c))).toEqual(['5', '5', '6']);
    ce.popScope();
    expect(calls.map((c) => value(ce, c))).toEqual(['1', '1', '2']);
  });

  test.each([
    ['with a block', ' {\n  function m(self: Self) -> real { 1 }\n}'],
    ['block-less', ''],
  ])(
    'a root conformance restated by a later batch keeps one edge (%s)',
    (_, first) => {
      const ce = new ComputeEngine();
      expect(run(ce, 'type T = tuple<a: real>')).toEqual([]);
      run(ce, `${P}\ntype T is P${first}`);
      expect(
        run(ce, 'type T is P {\n  function m(self: Self) -> real { 2 }\n}')
      ).toEqual([]);
      const protocol = ce._protocolRegistry['P']!;
      ce.pushScope();
      expect(
        run(
          ce,
          'protocol Q extends P {}\ntype string is Q {\n  function m(self: Self) -> real { 9 }\n}'
        )
      ).toEqual([]);
      expect(
        protocolEdges(protocol, ce as never).filter((e) => e.targetKey === 'T')
      ).toHaveLength(1);
      expect(value(ce, 'm(T(1))')).toBe('2');
      expect(value(ce, 'P.m(T(1))')).toBe('2');
      ce.popScope();
    }
  );

  test('a protocol property is stored with the type its protocol named', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'type Unit = tuple<v: string>\nprotocol P { readwrite u: Unit }\n' +
          'type Box = object{w: Unit} is P {\n' +
          '  get u(self: Self) -> Unit { self.w }\n' +
          '  set u(self: Self, v: Unit) -> Self { self.w = v\n    self }\n}\n' +
          'let b = Box(w: Unit("x"))\nlet o = Unit("y")\nlet o2 = Unit("z")'
      )
    ).toEqual([]);
    ce.pushScope();
    expect(run(ce, 'type Unit = tuple<n: real>')).toEqual([]);
    expect(value(ce, 'b.(P.u) = o\nb.(P.u)')).toBe('Unit("y")');
    expect(value(ce, 'b.u = o2\nb.u')).toBe('Unit("z")');
    ce.popScope();
  });

  test('a filled forward type settles the edge of an ancestor that the scope shadows', () => {
    const ce = new ComputeEngine();
    expect(
      run(ce, 'protocol P { readonly area: real }\nprotocol Q extends P {}')
    ).toEqual([]);
    const protocol = ce._protocolRegistry['P']!;
    ce.pushScope();
    run(
      ce,
      'protocol P { readonly side: real }\ntype holder = tuple<x: type Sq>\ntype Sq is Q'
    );
    expect(run(ce, 'type Sq = object{area: real}')).toEqual([]);
    expect(protocolEdges(protocol).map((e) => e.pending)).toEqual([false]);
    ce.popScope();
  });
});

describe('DISPATCH IN A SCOPE', () => {
  test('(a) a qualified call of a protocol of a pushed scope dispatches', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    const source =
      'protocol P {\n  function m(self: Self) -> real\n}\n' +
      'type T = tuple<a: real> is P {\n  function m(self: Self) -> real { 7 }\n}\n' +
      'let t = T(1)';
    expect(run(ce, source)).toEqual([]);
    for (const call of ['P.m(t)', 'm(t)', 't.m()']) {
      const r = executeEpsil(ce, call);
      expect(r.diagnostics).toEqual([]);
      expect(r.value?.toString()).toBe('7');
    }
    ce.popScope();
  });

  test('(b) a declaration in a pushed scope neither removes nor adds a dispatcher of the root', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol P {\n  function k(self: Self) -> real\n}\n' +
          'type T = tuple<a: real> is P {\n  function k(self: Self) -> real { 3 }\n}'
      )
    ).toEqual([]);
    const global = ce._evalContextStack[1].lexicalScope;
    ce.pushScope();
    expect(run(ce, 'protocol P {\n  function j(self: Self) -> real\n}')).toEqual(
      []
    );
    expect(global.bindings.has('k')).toBe(true);
    expect(global.bindings.has('j')).toBe(false);
    ce.popScope();
    expect(ce.lookupDefinition('j')).toBeUndefined();
    const r = executeEpsil(ce, 'k(T(1))');
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('3');
  });

  test('(c) a default value of a protocol of a pushed scope does not reach the root', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol P {\n  function k(self: Self, n: real = 1) -> real\n}\n' +
          'type T = tuple<a: real> is P {\n  function k(self: Self, n: real) -> real { n }\n}'
      )
    ).toEqual([]);
    const signature = ce.lookupDefinition('k')!.operator!.signature.toString();
    ce.pushScope();
    let r = executeEpsil(
      ce,
      'const c = 40\nprotocol P {\n  function k(self: Self, n: real = c, j: real = 2) -> real\n}\n' +
        'type U = tuple<a: real> is P {\n  function k(self: Self, n: real, j: real) -> real { n + j }\n}\n' +
        'k(U(1))'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('42');
    ce.popScope();
    expect(ce.lookupDefinition('k')!.operator!.signature.toString()).toBe(
      signature
    );
    for (const call of ['k(T(1))', 'P.k(T(1))']) {
      r = executeEpsil(ce, call);
      expect(r.diagnostics).toEqual([]);
      expect(r.value?.toString()).toBe('1');
    }
  });

  test('(d) a conformance made in a pushed scope leaves no pending edge on the outer records', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'protocol P {\n  function m(self: Self) -> real\n}')).toEqual(
      []
    );
    ce.pushScope();
    expect(run(ce, 'type U = tuple<a: real> is P').join()).toMatch(
      /protocol-implementation-pending/
    );
    const u = record(ce, 'U');
    ce.popScope();
    const protocol = ce._protocolRegistry['P']!;
    expect(protocol.conformances).toEqual([]);
    expect(heldEdges(u, protocol).map((e) => e.pending)).toEqual([true]);
    // A later program of the root is not told about the edge of `U`.
    expect(run(ce, '1')).toEqual([]);
  });

  test('(e) the new variant of a shadowing sum does not get the conformance of the outer sum', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol Area {\n  function area(self: Self) -> real\n}\n' +
          'type shape = circle(r: real) | dot\n' +
          'type shape is Area {\n  function area(self: Self) -> real { 1 }\n}'
      )
    ).toEqual([]);
    ce.pushScope();
    expect(
      run(ce, 'type shape = circle(r: real) | dot | square(s: real)')
    ).toEqual([]);
    const protocol = ce._protocolRegistry['Area']!;
    for (const variant of ['circle', 'dot', 'square'])
      expect(heldEdges(record(ce, variant), protocol)).toEqual([]);
    expect(run(ce, 'area(square(2))')).toContain(
      'protocol-implementation-missing'
    );
    ce.popScope();
    const r = executeEpsil(ce, 'area(circle(2))');
    expect(r.value?.toString()).toBe('1');
  });

  test('a conformance declared in a pushed scope is reached from the root through the value', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'protocol P {\n  function m(self: Self) -> real\n}')).toEqual(
      []
    );
    ce.pushScope();
    const value = executeEpsil(
      ce,
      'type T = tuple<a: real> is P {\n  function m(self: Self) -> real { 2 * self.a }\n}\nT(4)'
    ).value!;
    ce.popScope();
    expect(() => ce.type('T')).toThrow(/Unknown type/);
    expect(ce.function('m', [value]).evaluate().toString()).toBe('8');
    expect(ce._typeResolver.conformsTo!(value.type.type, 'P')).toBe(true);
  });
});

describe('C2: A `where … is P` SLOT KEEPS THE PROTOCOL IT NAMED', () => {
  test('(f) a generic function called in a scope that shadows the protocol of its clause', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'protocol P {\n  function f(self: Self) -> real\n}')).toEqual(
      []
    );
    ce.pushScope();
    // `P#2` shadows the root `P`; the clause of `g` names `P#2`.
    expect(
      run(
        ce,
        'protocol P {\n  function f(self: Self) -> real\n}\n' +
          'type T = tuple<a: real> is P {\n  function f(self: Self) -> real { self.a }\n}\n' +
          'function g(x: T) -> real where T is P { f(x) }'
      )
    ).toEqual([]);
    ce.pushScope();
    // `P#3` shadows `P#2` where `g` is called.
    expect(run(ce, 'protocol P {\n  function h(self: Self) -> real\n}')).toEqual(
      []
    );
    const r = executeEpsil(ce, 'g(T(3))');
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('3');
    ce.popScope();
    ce.popScope();
  });
});

describe('(g) THE DECLARED TYPE OF A LOCAL OF AN IMPLEMENTATION', () => {
  test('keeps the record its program resolved after a later program of the scope shadows it', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'type Unit = tuple<u: real>\nlet u0 = Unit(5)')).toEqual([]);
    ce.pushScope();
    expect(
      run(
        ce,
        'protocol Make {\n  function make(self: Self) -> real\n}\n' +
          'type Box = tuple<b: real> is Make {\n' +
          '  function make(self: Self) -> real {\n    let v: Unit = u0\n    v.u + self.b\n  }\n' +
          '}'
      )
    ).toEqual([]);
    // A later program of the same scope declares `Unit`, shadowing the root.
    expect(run(ce, 'type Unit = integer')).toEqual([]);
    for (const call of ['Box(2).make()', 'Make.make(Box(2))']) {
      const r = executeEpsil(ce, call);
      expect(r.diagnostics).toEqual([]);
      expect(r.value?.toString()).toBe('7');
    }
    ce.popScope();
  });
});

/** Make the weak reference of `r` to its scope dead, as after the garbage
 * collector took the scope. */
function collectScopeOf(r: object): void {
  Object.defineProperty(r, '_scope', {
    value: { deref: () => undefined },
    enumerable: false,
    writable: true,
    configurable: true,
  });
}

describe('THE RECORDS THAT A CONFORMANCE OR A SCOPE NAMES', () => {
  test('the expansion of a conformance reads the parents of the protocol, not their names', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol P {\n  function f(self: Self) -> real\n}\n' +
          'protocol Q extends P {\n  function g(self: Self) -> real\n}'
      )
    ).toEqual([]);
    const outerP = ce._protocolRegistry['P']!;
    ce.pushScope();
    expect(run(ce, 'protocol P {\n  function h(self: Self) -> real\n}')).toEqual(
      []
    );
    const innerP = ce._protocolRegistry['P']!;
    expect(
      run(
        ce,
        'type T = tuple<a: real> is Q {\n' +
          '  function f(self: Self) -> real { 1 }\n' +
          '  function g(self: Self) -> real { 2 }\n' +
          '}'
      )
    ).toEqual([]);
    const t = record(ce, 'T');
    expect(heldEdges(t, outerP).map((e) => e.targetKey)).toEqual(['T']);
    expect(heldEdges(t, innerP)).toEqual([]);
    ce.popScope();
  });

  test('a whole-sum conformance conforms the variants of the sum, not a type of the same name in the scope', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol Area {\n  function area(self: Self) -> real\n}\n' +
          'type shape = circle(r: real) | dot'
      )
    ).toEqual([]);
    const circle = record(ce, 'circle');
    ce.pushScope();
    expect(run(ce, 'type circle = tuple<s: string>')).toEqual([]);
    const inner = record(ce, 'circle');
    expect(
      run(
        ce,
        'type shape is Area {\n  function area(self: Self) -> real { 1 }\n}'
      )
    ).toEqual([]);
    const protocol = ce._protocolRegistry['Area']!;
    expect(heldEdges(circle, protocol).map((e) => e.targetKey)).toEqual([
      'circle',
    ]);
    expect(heldEdges(inner, protocol)).toEqual([]);
    ce.popScope();
    const r = executeEpsil(ce, 'area(circle(2))');
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('1');
  });

  test('a forward type filled after a popped scope declared the protocol again settles the outer conformance', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol Area { readonly area: real }\n' +
          'type holder = tuple<x: type Sq>\n' +
          'type Sq is Area'
      ).join()
    ).toMatch(/protocol-implementation-pending/);
    ce.pushScope();
    expect(run(ce, 'protocol Area { readonly area: real }')).toEqual([]);
    ce.popScope();
    expect(run(ce, 'type Sq = object{area: real}')).toEqual([]);
    const r = executeEpsil(ce, 'Sq(area: 2).(Area.area)');
    expect(r.diagnostics).toEqual([]);
    expect(r.value?.toString()).toBe('2');
  });

  test('`ce.conformsTo()` names no protocol that the current scope does not see', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    expect(run(ce, 'protocol Hidden {}\ntype integer is Hidden')).toEqual([]);
    expect(ce.conformsTo('integer', 'Hidden')).toBe(true);
    ce.popScope();
    expect(ce.conformsTo('integer', 'Hidden')).toBe(false);
  });

  test('a protocol of the global scope is not seen from a scope that is not its descendant', () => {
    const ce = new ComputeEngine();
    expect(
      run(ce, 'protocol Glob {\n  function globm(self: Self) -> real\n}')
    ).toEqual([]);
    expect(protocolsWithMember(ce, 'globm').map((r) => r.name)).toEqual([
      'Glob',
    ]);
    // A Document profile scope is a child of the library scope, not of the
    // global scope (spec T4).
    const profile = ce.createScope({}, ce.contextStack[0].lexicalScope);
    ce.pushScope(profile);
    expect(protocolsWithMember(ce, 'globm')).toEqual([]);
    ce.popScope();
  });

  test('a protocol whose scope was collected keeps no dispatcher of the global scope', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    expect(
      run(ce, 'protocol Gone {\n  function gonem(self: Self) -> real\n}')
    ).toEqual([]);
    const gone = ce._protocolRegistry['Gone']!;
    ce.popScope();
    collectScopeOf(gone);
    // A protocol of the root that declares the same member, rolled back: its
    // dispatcher in the global scope is an orphan, and is removed.
    const global = ce._evalContextStack[1].lexicalScope;
    const restore = ce._protocolRegistryRollbackPoint();
    expect(
      run(ce, 'protocol Other {\n  function gonem(self: Self) -> real\n}')
    ).toEqual([]);
    expect(global.bindings.has('gonem')).toBe(true);
    restore();
    syncProtocolDispatchers(ce);
    expect(global.bindings.has('gonem')).toBe(false);
  });
});

describe('CONFORMANCES OF TWO RECORDS OF ONE NAME', () => {
  test('a conditional conformance of a shadowing generic type is not on the head of the outer one', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'protocol P {}\ntype Box<T> = tuple<v: T>')).toEqual([]);
    expect(run(ce, 'type Box<T> is P where T is P')).toEqual([]);
    ce.pushScope();
    expect(run(ce, 'type Box<T> = tuple<w: T>')).toEqual([]);
    expect(run(ce, 'type Box<T> is P where T is P')).toEqual([]);
    // A second conditional conformance of the inner `Box` conflicts, and the
    // message prints names, not keys.
    const r = executeEpsil(ce, 'type Box<T> is P where T: integer');
    const text = JSON.stringify([r.value?.toString(), r.diagnostics]);
    expect(text).toContain('protocol-conformance-overlap');
    expect(text).not.toContain('Box#2');
    ce.popScope();
  });

  test('the effects of a dispatcher follow the protocols of the reading scope', () => {
    const ce = new ComputeEngine();
    const effects = () => ce.lookupDefinition('m')!['operator'].effects;
    expect(
      run(
        ce,
        'protocol P {\n  function m(self: Self) -> real\n}\n' +
          'type T = tuple<a: real> is P {\n  function m(self: Self) -> real { 1 }\n}'
      )
    ).toEqual([]);
    const root = ce.lookupDefinition('m');
    expect(effects()).toBeUndefined();
    ce.pushScope();
    const cell = ce.context.lexicalScope;
    expect(
      run(
        ce,
        'protocol Q {\n  function m(self: Self) -> real\n}\n' +
          'type U = tuple<a: real> is Q {\n  function m(self: Self) -> real { Random() }\n}'
      )
    ).toEqual([]);
    const read = () => root!['operator'].effects;
    expect(read()).toEqual(['random']);
    ce.popScope();
    // The kept scope is left and entered again: no version moves.
    expect(read()).toBeUndefined();
    ce.pushScope(cell);
    expect(read()).toEqual(['random']);
    ce.popScope();
  });
});

describe('THE CHAIN OF THE RECORDS OF A NAME', () => {
  test('a record whose scope was collected leaves the chain', () => {
    const table: Record<string, ScopedRecord> = {};
    const [a, b, c, d]: ScopedRecord[] = [1, 2, 3, 4].map(() => ({
      name: 'Point',
    }));
    for (const [i, r] of [a, b, c].entries())
      enterRecord(table, r, { parent: null }, i, undefined);
    expect(recordsOfName(table.Point)).toEqual([c, b, a]);
    collectScopeOf(b);
    expect(recordsOfName(table.Point)).toEqual([c, a]);
    enterRecord(table, d, { parent: null }, 4, undefined);
    expect(recordsOfName(table.Point)).toEqual([d, c, a]);
    expect(recordOfKey(table, 'Point#2')).toBe(b);
  });

  test('a rollback does not give a key twice', () => {
    const table: Record<string, ScopedRecord> = {};
    const a: ScopedRecord = { name: 'Point' };
    const b: ScopedRecord = { name: 'Point' };
    const c: ScopedRecord = { name: 'Point' };
    enterRecord(table, a, { parent: null }, 1, undefined);
    enterRecord(table, b, { parent: null }, 2, undefined);
    expect(recordKey(b)).toBe('Point#2');
    // The rollback of a pre-pass puts the earlier record back.
    table.Point = a;
    enterRecord(table, c, { parent: null }, 3, undefined);
    expect(recordKey(c)).toBe('Point#3');
    expect(recordsOfName(table.Point)).toEqual([c, a]);
    expect(recordOfKey(table, 'Point#2')).toBe(b);
    expect(recordOfKey(table, 'Point#3')).toBe(c);
  });
});

describe('THE KEY OF A FIRST RECORD AFTER A ROLLBACK', () => {
  test('a first record after a rolled back first record gets a key of its own', () => {
    const table: Record<string, ScopedRecord> = {};
    const a: ScopedRecord = { name: 'Point' };
    const b: ScopedRecord = { name: 'Point' };
    enterRecord(table, a, { parent: null }, 1, undefined);
    // A failed declaration rolls the first record of the name back.
    delete table.Point;
    enterRecord(table, b, { parent: null }, 2, undefined);
    expect(recordKey(a)).toBe('Point');
    expect(recordKey(b)).toBe('Point#2');
    expect(recordOfKey(table, 'Point')).toBe(a);
    expect(recordOfKey(table, 'Point#2')).toBe(b);
  });

  test('the first record of the run after the pre-pass keeps the name as its key', () => {
    const table: Record<string, ScopedRecord> = {};
    const a: ScopedRecord = { name: 'Point' };
    const b: ScopedRecord = { name: 'Point' };
    enterRecord(table, a, { parent: null }, 1, undefined, true);
    delete table.Point;
    enterRecord(table, b, { parent: null }, 2, undefined);
    expect(recordKey(a)).not.toBe('Point');
    expect(recordKey(b)).toBe('Point');
    expect(recordOfKey(table, recordKey(a))).toBe(a);
    expect(recordOfKey(table, 'Point')).toBe(b);

    const ce = new ComputeEngine();
    expect(run(ce, 'type Point = tuple<x: real>')).toEqual([]);
    expect(recordKey(record(ce, 'Point'))).toBe('Point');
  });

  test('a pre-pass that shadows the name in a nested scope changes no serial', () => {
    const table: Record<string, ScopedRecord> = {};
    const outer = { parent: null };
    const [a, b, c]: ScopedRecord[] = [1, 2, 3].map(() => ({ name: 'Point' }));
    enterRecord(table, a, outer, 1, undefined, true);
    enterRecord(table, b, { parent: outer }, 1, undefined, true);
    expect(recordKey(b)).toMatch(/^Point#0/);
    expect(recordsOfName(table.Point)).toEqual([b, a]);
    // The rollback of the pre-pass.
    delete table.Point;
    enterRecord(table, c, outer, 2, undefined);
    expect(recordKey(c)).toBe('Point');
  });

  test('a record after a provisional record gets the next serial of its name', () => {
    const table: Record<string, ScopedRecord> = {};
    // Enough provisional keys that the counter has two digits.
    for (let i = 0; i < 10; i++)
      enterRecord({}, { name: 'Other' }, { parent: null }, 1, undefined, true);
    const a: ScopedRecord = { name: 'Point' };
    const b: ScopedRecord = { name: 'Point' };
    enterRecord(table, a, { parent: null }, 1, undefined, true);
    enterRecord(table, b, { parent: null }, 2, undefined);
    expect(recordKey(b)).toBe('Point#2');
  });
});

describe('THE EDGES THAT THE CHECKS OF A CONFORMANCE READ', () => {
  test('a conditional conformance of a sibling scope does not overlap', () => {
    const ce = new ComputeEngine();
    expect(run(ce, 'protocol P {}')).toEqual([]);
    ce.pushScope();
    expect(
      run(ce, 'protocol Q extends P {}\ntype list<T> is Q where T: integer')
    ).toEqual([]);
    ce.popScope();
    ce.pushScope();
    expect(
      run(ce, 'protocol Q extends P {}\ntype list<T> is Q where T: string')
    ).toEqual([]);
    ce.popScope();
  });
});

describe('A ROOT CONDITIONAL IMPLEMENTATION AT A TYPE OF A CHILD SCOPE', () => {
  const SIZED =
    'protocol Sized { function size(self: Self) -> string }\n' +
    'type real is Sized { function size(self: real) -> string { "r" } }';
  const call = (body: string, shadow: boolean): unknown[] => {
    const ce = new ComputeEngine();
    const root =
      SIZED +
      (shadow
        ? '\ntype Unit = tuple<v: string> is Sized { function size(self: Self) -> string { "root" } }'
        : '') +
      `\ntype list<T> is Sized where T is Sized { function size(self) -> string { ${body} } }`;
    expect(run(ce, root)).toEqual([]);
    ce.pushScope();
    const r = executeEpsil(
      ce,
      'type Unit = tuple<u: real> is Sized { function size(self: Self) -> string { "u" } }\n[Unit(1)].size()'
    );
    ce.popScope();
    return [r.value?.toString(), r.diagnostics];
  };

  test.each([
    ['let a: T = self[1]; a.size()', false, '"u"'],
    ['if (self[1] is T) { "yes" } else { "no" }', false, '"yes"'],
    ['let a: T = self[1]; a.size()', true, '"u"'],
    ['if (self[1] is T) { "yes" } else { "no" }', true, '"yes"'],
    // A name written in the body keeps the record of its home.
    [
      'let a: T = self[1]; if (a is Unit) { "root" } else { a.size() }',
      true,
      '"u"',
    ],
    [
      'let a: T = self[1]; let b: Unit = Unit("x"); "\\(a.size())\\(b.size())"',
      true,
      '"uroot"',
    ],
  ])('`%s` (a root `Unit`: %s)', (body, shadow, expected) => {
    expect(call(body, shadow)).toEqual([expected, []]);
  });

  test('two records of one name in the solution of a clause variable', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        `${SIZED}\n` +
          'type Unit = tuple<v: string> is Sized { function size(self: Self) -> string { "root" } }\n' +
          'type list<T> is Sized where T is Sized { function size(self) -> string {\n' +
          '  let a: T = self[1]\n  let b: T = self[2]\n  "\\(a.size())\\(b.size())"\n} }\n' +
          'let r = Unit("x")'
      )
    ).toEqual([]);
    ce.pushScope();
    expect(
      run(
        ce,
        'type Unit = tuple<u: real> is Sized { function size(self: Self) -> string { "u" } }'
      )
    ).toEqual([]);
    for (const [source, expected] of [
      ['[r, Unit(1)].size()', '"rootu"'],
      ['[Unit(1), r].size()', '"uroot"'],
    ]) {
      const result = executeEpsil(ce, source);
      expect(result.diagnostics).toEqual([]);
      expect(result.value?.toString()).toBe(expected);
    }
    ce.popScope();
  });
});

describe('THE EFFECTS OF AN UNQUALIFIED PROPERTY STORE', () => {
  test('a setter of a popped scope does not reach a store of the root', () => {
    const ce = new ComputeEngine();
    expect(
      run(
        ce,
        'protocol A { readwrite age: integer }\n' +
          'type P = object{n: integer} is A {\n' +
          '  get age(self: Self) -> integer { self.n }\n' +
          '  set age(self: Self, v: integer) -> Self { self.n = v\n    self }\n' +
          '}\nlet p = P(n: 1)'
      )
    ).toEqual([]);
    const store = (name: string) =>
      ce.box(['Assign', ['Field', name, { str: 'age' }], 3] as never).effects;
    expect(store('p')).toEqual(['state']);
    ce.pushScope();
    expect(
      run(
        ce,
        'protocol B { readwrite age: integer }\n' +
          'type Q = object{n: integer} is B {\n' +
          '  get age(self: Self) -> integer { self.n }\n' +
          '  set age(self: Self, v: integer) -> Self { self.n = v + Random()\n    self }\n' +
          '}\nlet q = Q(n: 1)'
      )
    ).toEqual([]);
    expect(store('q')).toEqual(['random', 'state']);
    ce.popScope();
    expect(store('p')).toEqual(['state']);
  });
});
