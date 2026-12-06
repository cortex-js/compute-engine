import { ComputeEngine } from '../../../../src/compute-engine';
import { parseType } from '../../../../src/common/type/parse';
import { typeToString } from '../../../../src/common/type/serialize';
import { isSubtype } from '../../../../src/common/type/subtype';
import {
  collectionElementType,
  functionResult,
} from '../../../../src/common/type/utils';
import {
  freeTypeVariables,
  solveTypeArguments,
} from '../../../../src/common/type/instantiate';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import type { Type } from '../../../../src/common/type/types';

const scopedEngine = new ComputeEngine();

beforeEach(() => scopedEngine.pushScope());
afterEach(() => scopedEngine.popScope());

//
// Type variables (parametric polymorphism), PHASE 1 — the type layer only.
//
// `docs/TYPE-SYSTEM.md`: a polytype is a `where`
// clause trailing a function signature. This file pins the type-layer half of
// the §11 test plan: parse/serialize round trips, per-arm α-equivalence, the
// §7.2 declaration-time rejections (with their exact error codes), the two
// polytype subtype rules that exist in v1, and the no-mutation invariant on
// substitution.
//
// APPLYING a generic function (call-site instantiation) is phase 2 and is
// deliberately not exercised here.
//

const ce = new ComputeEngine();

/** The type-variable error code carried by the thrown error's message. */
function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const m = message.match(
      /(unresolved-type-variable|unsolvable-type-variable|unsupported-variable-position|reserved-type-name)/
    );
    return m ? m[1] : `(no code) ${message.replace(/\s+/g, ' ').trim()}`;
  }
  return '(did not throw)';
}

describe('DECLARATION-TIME VALIDATION (§7.2)', () => {
  test('a NESTED free variable is rejected on the object route too', () => {
    // Not just a bare variable at the top: an open type at ANY depth must not
    // box, or it escapes into the algebra (whose helpers assert on open input).
    expect(
      codeOf(() =>
        ce.type({
          kind: 'list',
          elements: { kind: 'variable', name: 'T' },
        } as Type)
      )
    ).toBe('unresolved-type-variable');
    expect(
      codeOf(() =>
        ce.type({
          kind: 'tuple',
          elements: [
            { type: 'integer' },
            { type: { kind: 'variable', name: 'T' } },
          ],
        } as Type)
      )
    ).toBe('unresolved-type-variable');
    // A CLOSED object-route type is unaffected.
    expect(
      ce.type({ kind: 'list', elements: 'integer' } as Type).toString()
    ).toBe('list<integer>');
  });

  test('`__proto__` is a legal type-variable name (no prototype pollution)', () => {
    const engine = scopedEngine;
    const SIGNATURE = '(__proto__) -> __proto__ where __proto__';
    expect(() => engine.declare('pid', { signature: SIGNATURE })).not.toThrow();
    expect(engine.lookupDefinition('pid')!.operator!.signature.toString()).toBe(
      SIGNATURE
    );
    const e = engine.box(['pid', 5]);
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('integer');
    // The α-equivalence renaming map is prototype-free too.
    expect(isSubtype(parseType(SIGNATURE), parseType('(U) -> U where U'))).toBe(
      true
    );
    // Nothing leaked onto `Object.prototype`.
    expect(({} as any).name).toBeUndefined();
  });

  test('`where` is a reserved type name (`forall` no longer is)', () => {
    const engine = new ComputeEngine();
    expect(codeOf(() => engine.declareType('where', 'number'))).toBe(
      'reserved-type-name'
    );
    expect(() => engine.declareType('forall', 'number')).not.toThrow();
  });
});

//
// ────────────────────────────────────────────────────────────────────────────
// PHASE 2 — call-site inference (§4.3–§4.7, §5, §8, §11 of the design)
// ────────────────────────────────────────────────────────────────────────────
//

/** A fresh engine per test: declarations and inferred symbol types are
 * engine-global, and several rows below deliberately narrow a symbol. */
function fresh(): ComputeEngine {
  return new ComputeEngine();
}

/** Solve `sig` (a polytype string) against ground actual type strings, and
 * report the substituted signature — or `FAIL` with the §8 detail lines. */

/** The solved binding of `name`, as a string. */
function solvedVar(sig: string, actuals: string[], name: string): string {
  const arm = parseType(sig) as any;
  const r = solveTypeArguments(
    arm,
    actuals.map((a) => parseType(a))
  );
  return typeToString(r.bindings[name]);
}

describe('SOLVER — the §4.7 worked examples (unit)', () => {
  test('dictionary and record element extraction matches `collectionElementType`', () => {
    // Indexing a dictionary/record yields a `(key, value)` ENTRY — the solver
    // mirrors `collectionElementType`, which the OBJECT (non-primitive) shapes
    // used to fall through, silently dropping the bound.
    expect(
      typeToString(collectionElementType(parseType('dictionary<number>'))!)
    ).toBe('tuple<string, number>');
    expect(
      solvedVar('(collection<T>) -> T where T', ['dictionary<number>'], 'T')
    ).toBe('tuple<string, number>');
    // A record type is closed (a value has only its listed fields), so the
    // value of an entry is the join of the field types.
    expect(
      typeToString(
        collectionElementType(parseType('record{a: integer, b: string}'))!
      )
    ).toBe('tuple<string, integer | string>');
    expect(
      solvedVar(
        '(collection<T>) -> T where T',
        ['record{a: integer, b: string}'],
        'T'
      )
    ).toBe('tuple<string, integer | string>');
    // End to end: the operand pins `T`; it does not fall to the S3 `unknown`.
    const ce = scopedEngine;
    ce.declare('entryOf', { signature: '(collection<T>) -> T where T' });
    const d = ce.box([
      'Dictionary',
      ['Tuple', ce.string('a'), 1],
      ['Tuple', ce.string('b'), 2],
    ]);
    const e = ce.box(['entryOf', d]);
    expect(e.isValid).toBe(true);
    // The literal has exactly its fields, so it is solved as
    // `dictionary<integer>` (CE-77), while the declared record type above is
    // open.
    expect(e.type.toString()).toBe('tuple<string, integer>');
  });
});

describe('END TO END — a user-declared generic operator', () => {
  test('§4.7 rows, through `ce.declare` and a call', () => {
    const ce = scopedEngine;
    ce.declare('idf', { signature: '(T) -> T where T' });
    expect(ce.box(['idf', 5]).type.toString()).toBe('integer');

    ce.declare('firstOf', { signature: '(list<T>) -> T where T' });
    expect(ce.box(['firstOf', ['List', 1, 2, 3]]).type.toString()).toBe(
      'integer'
    );

    ce.declare('swap', {
      signature: '(tuple<T, U>) -> tuple<U, T> where T, U',
    });
    expect(ce.box(['swap', ['Tuple', 1, ce.string('a')]]).type.toString()).toBe(
      'tuple<string, integer>'
    );

    ce.declare('pack', { signature: '(T+) -> list<T> where T' });
    expect(ce.box(['pack', 1, 2.5]).type.toString()).toBe('list<real>');

    ce.declare('opt', { signature: '(T?) -> list<T> where T' });
    expect(ce.box(['opt']).type.toString()).toBe('list<unknown>');
    ce.declare('optb', { signature: '(T?) -> list<T> where T: number' });
    expect(ce.box(['optb']).type.toString()).toBe('list<number>');
  });

  test('bounded identity preserves kind AND dimensions', () => {
    const ce = scopedEngine;
    ce.declare('rev', {
      signature: '(T) -> T where T: indexed_collection',
    });
    const m = ce.box(['List', ['List', 1, 2, 3], ['List', 4, 5, 6]]);
    expect(m.type.toString()).toBe('matrix<integer^(2x3)>');
    expect(ce.box(['rev', m]).type.toString()).toBe('matrix<integer^(2x3)>');
  });

  test('a violated declared bound is an `incompatible-type` naming the BOUND (§8)', () => {
    const ce = scopedEngine;
    ce.declare('rev', { signature: '(T) -> T where T: indexed_collection' });
    const bad = ce.box(['rev', ['Set', 1, 2]]);
    expect(bad.isValid).toBe(false);
    // §8 rule 1: the displayed expected type is always GROUND.
    expect(bad.toString()).toContain('"indexed_collection"');
    expect(bad.toString()).toContain('set<integer>');
    expect(bad.toString()).not.toContain('where');
  });

  test('§8 blame — the OFFENDING operand carries the error, not the first one', () => {
    const ce = scopedEngine;
    ce.declare('rem2', { signature: '(T, T) -> T where T: number' });
    ce.declare('mtx', 'matrix<integer^(2x2)>');

    const bad = ce.box(['rem2', 5, 'mtx']);
    expect(bad.isValid).toBe(false);
    // The `5` is innocent — it satisfies `T: number` on its own. Blaming it
    // produced the self-contradictory "expected number, got integer".
    expect(bad.op1.isValid).toBe(true);
    expect(bad.op1.toString()).toBe('5');
    expect(bad.op2.isValid).toBe(false);
    expect(bad.op2.toString()).toContain('matrix<integer^(2x2)>');
    expect(bad.op2.toString()).toContain('"number"');

    // Reversed: the offending operand is now first, and it is the one blamed.
    const rev = ce.box(['rem2', 'mtx', 5]);
    expect(rev.isValid).toBe(false);
    expect(rev.op1.isValid).toBe(false);
    expect(rev.op2.isValid).toBe(true);
    expect(rev.op2.toString()).toBe('5');

    // A widening join, no union: `real` is what does not fit `T: integer`,
    // and the reported actual is `real` — never the innocent `integer`.
    ce.declare('gInt', { signature: '(T, T) -> T where T: integer' });
    ce.declare('iSym', 'integer');
    ce.declare('rSym', 'real');
    const g = ce.box(['gInt', 'iSym', 'rSym']);
    expect(g.isValid).toBe(false);
    expect(g.op1.isValid).toBe(true);
    expect(g.op2.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "integer", "real"), "rSym")'
    );
  });

  test('`never` neutrality — the `Concat([], [1])` shape', () => {
    const ce = scopedEngine;
    ce.declare('cat', {
      signature: '(list<T>, list<T>) -> list<T> where T',
    });
    expect(ce.box(['cat', ['List'], ['List', 1]]).type.toString()).toBe(
      'list<integer>'
    );
  });

  test('`never` neutrality beside a nested `unknown`: the result is not empty', () => {
    // The nested `unknown` is waived only when no other bound says
    // something, and the `never` of `[]` says nothing: `T` stays `unknown`,
    // in either operand order.
    const ce = scopedEngine;
    ce.declare('cat', {
      signature: '(list<T>, list<T>) -> list<T> where T',
    });
    ce.declare('lu', 'list<unknown>');
    expect(ce.box(['cat', 'lu', ['List']]).type.toString()).toBe(
      'list<unknown>'
    );
    expect(ce.box(['cat', ['List'], 'lu']).type.toString()).toBe(
      'list<unknown>'
    );
    expect(ce.box(['cat', ['List'], ['List']]).type.toString()).toBe(
      'list<never>'
    );
  });

  test('compose — the SAME answer with the operands in either order', () => {
    const ce = scopedEngine;
    ce.declare('f1', '(real) -> string');
    ce.declare('f2', '(integer) -> real');
    ce.declare('comp', {
      signature: '((U) -> V, (T) -> U) -> (T) -> V where T, U, V',
    });
    ce.declare('flip', {
      signature: '((T) -> U, (U) -> V) -> (T) -> V where T, U, V',
    });
    expect(ce.box(['comp', 'f1', 'f2']).type.toString()).toBe(
      '(integer) -> string'
    );
    expect(ce.box(['flip', 'f2', 'f1']).type.toString()).toBe(
      '(integer) -> string'
    );
  });

  test('multi-callback meet, and the disjoint-uppers failure with §8 blame', () => {
    const ce = scopedEngine;
    ce.declare('pInt', '(integer) -> boolean');
    ce.declare('pReal', '(real) -> boolean');
    ce.declare('pStr', '(string) -> boolean');
    ce.declare('both', {
      signature: '((T) -> boolean, (T) -> boolean) -> T where T',
    });
    expect(ce.box(['both', 'pInt', 'pReal']).type.toString()).toBe('integer');

    const bad = ce.box(['both', 'pInt', 'pStr']);
    expect(bad.isValid).toBe(false);
    // §8: the blamed operand is the conflicting one, and the expected type is
    // the GROUND arrow the other position pins.
    expect(bad.toString()).toContain('"(integer) -> boolean"');
    expect(bad.toString()).toContain('"(string) -> boolean"');
  });

  test('§8 lower-vs-upper conflict blames the callback', () => {
    const ce = scopedEngine;
    ce.declare('sPred', '(string) -> boolean');
    ce.declare('keep', {
      signature: '(list<T>, (T) -> boolean) -> list<T> where T',
    });
    const bad = ce.box(['keep', ['List', 1, 2, 3], 'sPred']);
    expect(bad.isValid).toBe(false);
    expect(bad.toString()).toContain('"(integer) -> boolean"');
    expect(bad.toString()).toContain('"(string) -> boolean"');
  });

  test('D8 — an absorbed `unknown` operand does not reject the callback', () => {
    const ce = scopedEngine;
    ce.declare('u', 'unknown'); // DECLARED unknown ⇒ non-inferable
    ce.declare('pInt', '(integer) -> boolean');
    ce.declare('d8', { signature: '((T) -> boolean, T) -> T where T' });
    const e = ce.box(['d8', 'pInt', 'u']);
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('unknown');
  });

  test('D10 — a broadcastable echo at a collection operand', () => {
    const ce = scopedEngine;
    ce.declare('neg2', {
      signature: '(x: broadcastable<T>) -> T where T: number',
    });
    expect(ce.box(['neg2', 5]).type.toString()).toBe('integer');
    // Admission at the scalar base, `T` bound to the FULL actual.
    expect(ce.box(['neg2', ['List', 1, 2, 3]]).type.toString()).toBe(
      'vector<integer^3>'
    );
  });

  test('D10 — the OPERATOR route echoes rank ≥ 2 without re-shaping it', () => {
    const ce = scopedEngine;
    ce.declare('pEcho', {
      signature: '(x: broadcastable<T>) -> T where T: number',
    });
    // A GROUND broadcastable is the reference answer: the wrapper builds the
    // operand's shape around the scalar per-element result.
    ce.declare('gEcho', {
      signature: '(x: broadcastable<number>) -> number',
    });
    const m22 = ['List', ['List', 1, 2], ['List', 3, 4]] as any;
    expect(ce.box(['gEcho', m22]).type.toString()).toBe('matrix<2x2>');
    // The polytype arm binds `T` to the operand's ELEMENT under D10 (re-ruled
    // 2026-08-04), so the wrapper builds the shape around it exactly as it
    // does for the ground reference — same encoding, no
    // `matrix<vector<integer^2>^(2x2)>` mix.
    expect(ce.box(['pEcho', m22]).type.toString()).toBe(
      'matrix<integer^(2x2)>'
    );
    // Rank 1 is unchanged (the re-shape happened to round-trip there).
    expect(ce.box(['pEcho', ['List', 1, 2, 3]]).type.toString()).toBe(
      'vector<integer^3>'
    );
    expect(ce.box(['gEcho', ['List', 1, 2, 3]]).type.toString()).toBe(
      'vector<3>'
    );
    // A declared collection-typed operand (not a literal) takes the same route.
    ce.declare('pm', 'matrix<integer^(2x2)>');
    expect(ce.box(['pEcho', 'pm']).type.toString()).toBe(
      'matrix<integer^(2x2)>'
    );
    // A repeated variable over a collection AND a scalar (`Remainder(M, 7)`)
    // no longer produces a union at all: element-binding joins the matrix's
    // LEAF with the scalar operand, so `T = integer` and the wrapper
    // gives the same clean matrix the ground reference does. (Before the
    // 2026-08-04 re-ruling this was the widen artifact
    // `matrix<integer | vector<integer^2>^(2x2)>` — the very
    // mixed encoding the wrapper exists to repair.)
    ce.declare('pRem', {
      signature: '(a: broadcastable<T>, b: broadcastable<T>) -> T where T: number',
    });
    expect(ce.box(['pRem', m22, 7]).type.toString()).toBe(
      'matrix<integer^(2x2)>'
    );
  });

  test('every result SHAPE gets the same wrap (value route)', () => {
    // D10 RE-RULED (2026-08-04). Under the old whole-actual bind, a
    // bare-variable result had to be short-circuited (it already WAS the
    // collection) while a result that merely MENTIONS the variable was wrapped
    // around the whole actual — one rank too high, and contradicted by the
    // runtime (`x ↦ (x, x)` over `[1, 2]` evaluates to `[(1,1), (2,2)]`, a
    // list of pairs of INTEGERS). Element-binding makes one rule cover both:
    // the arm instantiates to the PER-ELEMENT result and the ordinary
    // broadcast wrap re-adds the operand's rank.
    const ce = scopedEngine;
    ce.declare('vEcho', '(T) -> T where T');
    ce.declare('vTuple', '(T) -> tuple<T> where T');
    ce.declare('vList', '(T) -> list<T> where T');
    const xs = ['List', 1, 2, 3] as any;
    expect(ce.box(['vEcho', xs]).type.toString()).toBe('vector<integer^3>');
    // An unconstrained `T` binds the list whole (parameter-binding model).
    expect(ce.box(['vTuple', xs]).type.toString()).toBe(
      'tuple<vector<integer^3>>'
    );
    expect(ce.box(['vList', xs]).type.toString()).toBe(
      'list<vector<integer^3>>'
    );
    // A BOUNDED echo is still an echo.
    ce.declare('vBounded', '(T) -> T where T: indexed_collection');
    expect(ce.box(['vBounded', xs]).type.toString()).toBe('vector<integer^3>');
  });

  test('a POLYTYPE actual is admitted against the instantiated expected arrow', () => {
    const ce = scopedEngine;
    ce.declare('gid', '(T) -> T where T');
    ce.declare('useIt', {
      signature: '((integer) -> integer, integer) -> integer',
    });
    expect(ce.box(['useIt', 'gid', 3]).isValid).toBe(true);
  });

  test('open expected × polytype actual — v1 declines to unify, then admits', () => {
    const ce = scopedEngine;
    ce.declare('gp', '(U) -> boolean where U');
    ce.declare('hof', { signature: '((T) -> boolean, T) -> T where T' });
    // The generic callback contributes NO bound; `T` is pinned by argument 2.
    expect(ce.box(['hof', 'gp', 3]).type.toString()).toBe('integer');
    // With nothing else to pin it, `T` falls to S3.
    ce.declare('hof2', { signature: '((T) -> boolean) -> list<T> where T' });
    expect(ce.box(['hof2', 'gp']).type.toString()).toBe('list<unknown>');
  });
});

describe('GROUND-TYPE INVARIANT — no open type escapes as an expression type', () => {
  test('`functionResult` of a polytype is `unknown`, never the OPEN pattern', () => {
    // A dozen library `type:` handlers read `functionResult(callback.type)` and
    // pass it straight through (`Map(genericFn, xs)`).
    expect(typeToString(functionResult(parseType('(T) -> T where T'))!)).toBe(
      'unknown'
    );
    const ce = scopedEngine;
    ce.declare('gid', '(T) -> T where T');
    const mapped = ce.box(['Map', 'gid', ['List', 1, 2, 3]]);
    expect(mapped.isValid).toBe(true);
    expect(freeTypeVariables(mapped.type.type).size).toBe(0);
  });

  test('a generic call’s result type is always ground', () => {
    const ce = scopedEngine;
    ce.declare('g', { signature: '(T, list<U>) -> tuple<T, U> where T, U' });
    for (const call of [
      ['g', 1, ['List', ce.string('a')]],
      ['g', 'undeclaredSym', ['List']],
      ['g', 1, 'notAList'],
    ] as any[]) {
      const e = ce.box(call);
      expect(freeTypeVariables(e.type.type).size).toBe(0);
    }
  });
});

describe('GROUND-INVARIANT REGRESSION (§4.2 rule 1)', () => {
  // A previously-inferred symbol narrowed against a GENERIC parameter must end
  // with a GROUND type and must not throw — on all three narrow paths.
  const shapes: [string, (ce: ComputeEngine) => any][] = [
    ['(T) -> T where T', (ce) => ce.box(['g', 'q'])],
    ['(integer, T?) -> T where T', (ce) => ce.box(['g', 1, 'q'])],
    ['(T+) -> list<T> where T', (ce) => ce.box(['g', 'q'])],
  ];
  test.each(shapes)(
    '%s narrows an inferred symbol to a ground type',
    (sig, call) => {
      const ce = scopedEngine;
      ce.declare('g', { signature: sig });
      ce.box(['Add', 'q', 1]).evaluate(); // `q` is now INFERRED
      expect(() => call(ce)).not.toThrow();
      const e = call(ce);
      expect(e.isValid).toBe(true);
      // Ground: the symbol's type never mentions a type variable.
      expect(ce.box('q').type.toString()).not.toMatch(/\bT\b/);
      expect(freeTypeVariables(ce.box('q').type.type).size).toBe(0);
      expect(freeTypeVariables(e.type.type).size).toBe(0);
    }
  );
});

describe('ADMISSION-GATE PARITY (§4.5)', () => {
  /** Accept/reject for a call, under a generic signature and under its ground
   * instantiation — they must agree. */
  function parity(
    generic: string,
    ground: string,
    build: (ce: ComputeEngine) => any,
    setup?: (ce: ComputeEngine) => void
  ): [boolean, boolean] {
    const a = fresh();
    setup?.(a);
    a.declare('p', { signature: generic });
    const b = fresh();
    setup?.(b);
    b.declare('p', { signature: ground });
    return [build(a).isValid, build(b).isValid];
  }

  test('inferable unknown symbol', () => {
    const [g, r] = parity(
      '(T) -> T where T: number',
      '(number) -> number',
      (ce) => ce.box(['p', 'z']),
      (ce) => {
        ce.box(['Add', 'z', 1]).evaluate();
      }
    );
    expect(g).toBe(r);
    expect(g).toBe(true);
  });

  test('NON-inferable unknown operand (D8)', () => {
    const [g, r] = parity(
      '(T) -> T where T: number',
      '(number) -> number',
      (ce) => ce.box(['p', 'u']),
      (ce) => ce.declare('u', 'unknown')
    );
    expect(g).toBe(r);
    expect(g).toBe(true);
  });

  test('NON-inferable `any` operand at a BOUNDED variable (D8, any arm)', () => {
    // `any` is the top type: it is a subtype of nothing but itself, so a
    // variable it absorbs would fail EVERY declared bound — while the ground
    // signature admits an `any` operand unconditionally (the unknown/any gate).
    // `any` therefore absorbs exactly as `unknown` does.
    const [g, r] = parity(
      '(T) -> T where T: indexed_collection',
      '(indexed_collection) -> indexed_collection',
      (ce) => ce.box(['p', 'a']),
      (ce) => ce.declare('a', 'any')
    );
    expect(g).toBe(r);
    expect(g).toBe(true);
    // The D8 `unknown` arm at the SAME bounded shape stays green.
    const [gu, ru] = parity(
      '(T) -> T where T: indexed_collection',
      '(indexed_collection) -> indexed_collection',
      (ce) => ce.box(['p', 'u']),
      (ce) => ce.declare('u', 'unknown')
    );
    expect(gu).toBe(ru);
    expect(gu).toBe(true);
    // A library witness of each: the bound is not re-checked, but a genuinely
    // wrong operand is still refused.
    const ce2 = fresh();
    ce2.declare('rvA', 'any');
    expect(ce2.function('Reverse', [ce2.box('rvA')]).isValid).toBe(true);
    // A `set` is genuinely wrong for an `indexed_collection` bound; a STRING
    // is not, since strings became indexed collections of their characters.
    ce2.declare('rvSet', 'set<integer>');
    expect(ce2.function('Reverse', [ce2.box('rvSet')]).isValid).toBe(false);
  });

  test('a NESTED any is NOT waived, a nested unknown is — on both routes', () => {
    // The D8 waiver above is for a top type arriving as the WHOLE operand's
    // type. Under a constructor a nested `any` has no ground counterpart to
    // preserve: `(tuple<number>) -> number` refuses a `tuple<any>` operand,
    // so the generic reading must refuse it too rather than loosen past the
    // ground signature. A nested `unknown` is a placeholder component and is
    // deferred to the runtime check by both readings (user decision
    // 2026-09-30).
    for (const [nested, admitted] of [
      ['tuple<any>', false],
      ['tuple<unknown>', true],
    ] as const) {
      const [g, r] = parity(
        '(tuple<T>) -> T where T: number',
        '(tuple<number>) -> number',
        (ce) => ce.box(['p', 'n']),
        (ce) => ce.declare('n', nested)
      );
      expect([nested, g, r]).toEqual([nested, admitted, admitted]);
    }
    // Control: the same shape with an in-bound element is admitted by both.
    const [g2, r2] = parity(
      '(tuple<T>) -> T where T: number',
      '(tuple<number>) -> number',
      (ce) => ce.box(['p', 'n']),
      (ce) => ce.declare('n', 'tuple<integer>')
    );
    expect([g2, r2]).toEqual([true, true]);
  });

  test('a refuted operand is refuted under BOTH', () => {
    const [g, r] = parity(
      '(T) -> T where T: number',
      '(number) -> number',
      (ce) => ce.box(['p', ce.string('nope')])
    );
    expect(g).toBe(r);
    expect(g).toBe(false);
  });

  test('broadcastable lift', () => {
    const a = fresh();
    a.declare('p', {
      signature: '(x: broadcastable<T>) -> T where T: number',
    });
    const b = fresh();
    b.declare('p', { signature: '(x: broadcastable<number>) -> number' });
    expect(a.box(['p', ['List', 1, 2]]).isValid).toBe(
      b.box(['p', ['List', 1, 2]]).isValid
    );
  });

  test('deferred (overlap-provisional) collection admission', () => {
    const [g, r] = parity(
      '(list<T>) -> T where T',
      '(list<number>) -> number',
      (ce) => ce.box(['p', 'c']),
      (ce) => ce.declare('c', 'list')
    );
    expect(g).toBe(r);
  });

  test('`Spread` defers all validation under both', () => {
    const [g, r] = parity(
      '(T, T) -> T where T',
      '(number, number) -> number',
      (ce) => ce.box(['p', ['Spread', ['Tuple', 1, 2]]]),
      (ce) => undefined
    );
    expect(g).toBe(r);
  });

  test('non-strict mode admits under both', () => {
    const a = fresh();
    a.strict = false;
    a.declare('p', { signature: '(T) -> T where T: number' });
    const b = fresh();
    b.strict = false;
    b.declare('p', { signature: '(number) -> number' });
    expect(a.box(['p', a.string('nope')]).isValid).toBe(
      b.box(['p', b.string('nope')]).isValid
    );
  });
});

describe('LAZY-IDLE (§4.5 landmine ledger)', () => {
  // Named test: a `lazy: true` operator with a GENERIC signature performs no
  // inference and rejects no operand. If the lazy carve-out is ever closed,
  // this test must fail DELIBERATELY rather than silently activating every
  // dormant generic bound on the highest-traffic operators.
  test('a lazy operator with a generic signature stays idle', () => {
    const ce = scopedEngine;
    ce.declare('lz', {
      signature: '(list<T>) -> T where T: number',
      lazy: true,
      evaluate: (ops) => ops[0],
    });
    // An operand that flatly refutes the parameter is NOT rejected…
    const bad = ce.box(['lz', ce.string('not a list')]);
    expect(bad.isValid).toBe(true);
    // …and no bound is inferred: `T` falls to the S3 declared-bound fallback.
    expect(bad.type.toString()).toBe('number');
    expect(ce.box(['lz', ['List', 1, 2]]).type.toString()).toBe('number');
  });
});

describe('EFFECTS (§4.6) — substitution never touches the effects slot', () => {
  function probe(sig: string, callback: string): boolean {
    const ce = fresh();
    ce.declare('cb', callback);
    ce.declare('ap', { signature: sig });
    return ce.box(['ap', 'cb', 1]).isValid;
  }
  const ANY = '((T) any -> U, T) -> U where T, U';
  const PURE = '((T) -> U, T) -> U where T, U';

  test('`(T) any -> U` accepts pure, random and scope callbacks', () => {
    expect(probe(ANY, '(integer) -> string')).toBe(true);
    expect(probe(ANY, '(integer) random -> string')).toBe(true);
    expect(probe(ANY, '(integer) scope -> string')).toBe(true);
  });

  test('`(T) -> U` rejects effectful callbacks', () => {
    expect(probe(PURE, '(integer) -> string')).toBe(true);
    expect(probe(PURE, '(integer) random -> string')).toBe(false);
    expect(probe(PURE, '(integer) scope -> string')).toBe(false);
  });

  test('`effectsDeclared` is recorded from a polytype arrow', () => {
    // NOTE: §11 spells this row `(T) random -> U where T`, which its own
    // §4.1 result-reachability rule rejects (`U` occurs only in the result);
    // the reachable spelling is used instead.
    const ce = scopedEngine;
    ce.declare('g', '(T, U) random -> U where T, U');
    const def: any = ce.lookupDefinition('g');
    expect(def.value.effectsDeclared).toBe(true);
    expect(def.value.type.effects).toEqual(['random']);
  });
});

// The declaration boundary after generic function literals (`docs/TYPE-SYSTEM.md`)
// replaces the former rejection with an INSTALL path on all three
// v1 routes. The end-to-end behavior of an installed generic literal lives in
// `test/compute-engine/generic-function-literals.test.ts`; what is pinned here
// is the boundary itself — which values install, which are still refused, and
// with which diagnostic.
describe('THE DECLARATION BOUNDARY — a generic declaration takes a body', () => {
  const D7 = /generic declaration cannot take a function-literal body/;
  const RANK2 = /Type variables are introduced by a whole-signature/;
  const G11 = /generic OVERLOAD SET cannot take a function-literal body/;

  test('route 1 — `ce.assign` installs the literal', () => {
    const ce = scopedEngine;
    ce.declare('f', '(T) -> T where T');
    expect(() => ce.assign('f', ce.parse('x \\mapsto x'))).not.toThrow();
    expect(ce.box('f').type.toString()).toBe('(T) -> T where T');
    expect(ce.box(['f', 5]).evaluate().toString()).toBe('5');
    expect(ce.box(['f', 5]).type.toString()).toBe('integer');
  });

  test('route 1b — declare-with-value installs it too', () => {
    const ce = scopedEngine;
    expect(() =>
      ce.declare('h', {
        type: '(T) -> T where T',
        value: ce.parse('x \\mapsto x'),
      } as any)
    ).not.toThrow();
    expect(
      ce
        .box(['h', { str: 'a' }] as any)
        .evaluate()
        .toString()
    ).toBe('"a"');
  });

  test('route 2 — the `Assign` OPERATOR installs it, with no error value', () => {
    const ce = scopedEngine;
    ce.declare('f', '(T) -> T where T');
    const v = ce
      .box(['Assign', 'f', ['Function', ['Add', 'x', 1], 'x']])
      .evaluate();
    expect(v.toString()).not.toContain('incompatible-type');
    expect(ce.box(['f', 5]).evaluate().toString()).toBe('6');
  });

  test('route 3 — an Epsil annotated declaration', () => {
    const ce = scopedEngine;
    // The clause is parenthesized: in an annotation position a bare trailing
    // `where` would run into the `=` of the declaration.
    const { value } = executeEpsil(ce, 'let f: ((T) -> T where T) = x => x');
    expect(value.toString()).not.toContain('incompatible-type');
    expect(ce.box(['f', 5]).evaluate().toString()).toBe('5');
  });

  // `canonicalFunctionLiteral` LIFTS non-literals, so the boundary's
  // literal-vs-symbol discrimination reads the ORIGINAL operand: a
  // function-typed SYMBOL has no body to erase and keeps the honest
  // `Ground <: Poly` rejection.
  test('a function-typed SYMBOL is still an ordinary mismatch', () => {
    const ce = scopedEngine;
    ce.declare('g', '(integer) -> string');
    ce.declare('f', '(T) -> T where T');
    let caught: any;
    try {
      ce.assign('f', ce.symbol('g'));
    } catch (e) {
      caught = e;
    }
    expect(caught?.name).toBe('TypeCompatibilityError');
    expect(caught.message).toMatch(/is not compatible with the type/);
    expect(caught.message).not.toMatch(D7);
  });

  test('a NON-callable value is an ordinary mismatch', () => {
    const ce = scopedEngine;
    ce.declare('f', '(T) -> T where T');
    let caught: any;
    try {
      // NOTE: a non-string operand would be LIFTED into a constant lambda by
      // `canonicalFunctionLiteral` — which now INSTALLS (the G10 trusted
      // ascription); a string is not lifted.
      ce.assign('f', ce.string('nope'));
    } catch (e) {
      caught = e;
    }
    expect(caught?.message ?? '').not.toMatch(D7);
    expect(caught?.name).toBe('TypeCompatibilityError');
  });

  // G11 (§2.4) — the ONE polytype shape a literal body still cannot implement.
  test('G11 — a generic OVERLOAD SET keeps a dedicated rejection', () => {
    const ce = scopedEngine;
    ce.declare('m', '((T) -> T where T) & ((string) -> string)');
    let caught: any;
    try {
      ce.assign('m', ce.parse('x \\mapsto x'));
    } catch (e) {
      caught = e;
    }
    expect(caught?.name).toBe('TypeCompatibilityError');
    expect(caught.message).toMatch(G11);
  });

  test('G11 — …and as an error VALUE on the `Assign` operator route', () => {
    const ce = scopedEngine;
    ce.declare('m', '((T) -> T where T) & ((string) -> string)');
    const v = ce.box(['Assign', 'm', ['Function', 'x', 'x']]).evaluate();
    expect(v.toString()).toContain('incompatible-type');
    expect(v.toString()).toMatch(G11);
  });

  // SUPERSEDED by the generic-function-literals milestone (M1, phase 1): the
  // two WHOLE-SIGNATURE literal annotations — the signature-string sugar (E1)
  // and the full-signature return-slot marker (E2) — are now accepted and give
  // the literal a polymorphic `.type`. See
  // `test/compute-engine/generic-function-literals.test.ts`. The rank-2
  // per-parameter spelling keeps rejecting (G6), with the rule-stating message.
  test('a whole-signature `where` annotation on a literal is ACCEPTED (M1)', () => {
    const ce = scopedEngine;
    // signature-string sugar (E1)
    const a = ce.box([
      'Function',
      ['Add', 'x', 1],
      { str: '(x: T) -> T where T' },
    ] as any);
    expect(a.isValid).toBe(true);
    expect(a.type.toString()).toBe('(x: T) -> T where T');
    // return-slot full-signature marker (E2)
    const c = ce.box([
      'Function',
      ['Typed', 'x', { str: '(x: T) -> T where T' }],
      'x',
    ] as any);
    expect(c.isValid).toBe(true);
    expect(c.type.toString()).toBe('(x: T) -> T where T');
  });

  test('a `where` PARAMETER annotation (rank-2) is still rejected', () => {
    const ce = scopedEngine;
    const b = ce.box([
      'Function',
      1,
      ['Typed', 'x', { str: '(T) -> T where T' }],
    ] as any);
    expect(b.isValid).toBe(false);
    expect(b.toString()).toMatch(RANK2);
  });

  test('Epsil — a `where` parameter annotation is rejected, not a parse error', () => {
    const ce = scopedEngine;
    const { value, diagnostics } = executeEpsil(
      ce,
      'f(x: ((T) -> T where T)) = 1'
    );
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toMatch(RANK2);
  });
});

describe('QUERY APIS (D6 + D12) — `matches` and `couldMatch` pinned SEPARATELY', () => {
  // NOTE: §11 spells three of these rows with a RESULT-ONLY variable
  // (`() -> list<T> where T`, `() -> tuple<T, T> where T`), which phase 1's
  // result-reachability rule rejects at declaration time (§4.1). The nearest
  // constructible analogues are used, and each row still exercises the
  // property §11 names.
  const ce2 = fresh();

  test('the identity probe — the row where the two predicates DIVERGE', () => {
    // D12: pattern-side `matches` is a consistent existential ⇒ true.
    expect(ce2.type('(number) -> number').matches('(T) -> T where T')).toBe(
      true
    );
    // D6: `couldMatch` reads each occurrence as its bound — `any` in a
    // CONTRAVARIANT position is the tightest reading, so ⇒ false.
    expect(ce2.type('(number) -> number').couldMatch('(T) -> T where T')).toBe(
      false
    );
  });

  test('a covariant row — same answer on both predicates', () => {
    // Purely COVARIANT occurrences: `T` under a callback PARAMETER is flipped
    // twice, so the bound-reading (`any`) is the loose one there too. (§11
    // spells this row `() -> list<T>`, which the result-reachability rule
    // rejects; this is the nearest constructible analogue.)
    const pattern = '((T) -> boolean) -> list<T> where T';
    const subject = ce2.type('((integer) -> boolean) -> list<integer>');
    expect(subject.matches(pattern)).toBe(true);
    expect(subject.couldMatch(pattern)).toBe(true);
  });

  test('a repeated-variable row — true on BOTH (via a genuine join)', () => {
    // `matches`: `T = integer | string` is a real solution (D12's corrected
    // claim on the record). `couldMatch`: the wildcard reading.
    const pattern = '((T) -> boolean) -> tuple<T, T> where T';
    const subject = ce2.type(
      '((integer | string) -> boolean) -> tuple<integer, string>'
    );
    expect(subject.matches(pattern)).toBe(true);
    expect(subject.couldMatch(pattern)).toBe(true);
  });

  test('a pattern with no consistent instantiation does NOT match', () => {
    expect(ce2.type('(integer) -> string').matches('(T) -> T where T')).toBe(
      false
    );
  });

  test('subject-side — a generic function `couldMatch` `function` and its bound', () => {
    expect(ce2.type('(T) -> T where T').couldMatch('function')).toBe(true);
    expect(ce2.type('(T) -> T where T').matches('function')).toBe(true);
    // A BOUNDED variable reads as its bound in the `couldMatch` reading.
    expect(
      ce2
        .type('(T) -> T where T: indexed_collection')
        .couldMatch('(indexed_collection) -> indexed_collection')
    ).toBe(true);
  });

  test('subject-side `matches` against a ground pattern is rule 1', () => {
    expect(ce2.type('(T) -> T where T').matches('(number) -> number')).toBe(
      true
    );
    expect(ce2.type('(T) -> T where T').matches('(number) -> string')).toBe(
      false
    );
  });

  test('a ground pattern still costs nothing (unchanged answers)', () => {
    expect(ce2.type('integer').matches('number')).toBe(true);
    expect(ce2.type('integer').couldMatch('number')).toBe(true);
    expect(ce2.type('string').matches('number')).toBe(false);
  });
});

describe('ROUTE PARITY — `ce.function`, `ce.box`, `ce.parse`', () => {
  test('a generic user operator types identically on all three routes', () => {
    const ce = scopedEngine;
    ce.declare('firstOf', {
      signature: '(list<T>) -> T where T',
      evaluate: (ops) => ops[0],
    });
    const viaFn = ce.function('firstOf', [ce.box(['List', 1, 2])]);
    const viaBox = ce.box(['firstOf', ['List', 1, 2]]);
    const viaParse = ce.parse('\\mathrm{firstOf}(\\lbrack 1, 2\\rbrack)');
    expect(viaFn.type.toString()).toBe('integer');
    expect(viaBox.type.toString()).toBe('integer');
    expect(viaParse.type.toString()).toBe('integer');
    expect(viaFn.isValid && viaBox.isValid && viaParse.isValid).toBe(true);
  });
});

describe('COMPILE (§6)', () => {
  test('a generic user function itself DECLINES cleanly (no throw)', () => {
    const ce = scopedEngine;
    ce.declare('gg', {
      signature: '(T) -> T where T',
      evaluate: (ops) => ops[0],
    });
    expect(() => compile(ce.box(['gg', 'x']))).not.toThrow();
    expect(compile(ce.box(['gg', 'x']))?.code).toBe('');
  });
});

//
// PHASE 3a — overload sets × generics (§6 of the design, the `overload.ts`
// row). Each arm is instantiated INDEPENDENTLY at the call site; admissibility
// and specificity are computed on the INSTANTIATED arms; the viable-arm join
// that feeds operand inference therefore sees only ground types.
//

/** The minimal collection-handler set an operator needs to register, plus an
 * `at` handler unless `withAt` is false. */
function collectionHandlers(withAt = true): unknown {
  const handlers: Record<string, unknown> = {
    iterator: () => ({ next: () => ({ done: true, value: undefined }) }),
    count: () => 0,
  };
  if (withAt) handlers.at = () => undefined;
  return handlers;
}

describe('OVERLOADS × GENERICS (§6, per-arm instantiation)', () => {
  test('the same letter in two arms is two UNRELATED variables', () => {
    const ce = scopedEngine;
    ce.declare('pick', {
      signature: '((list<T>) -> T where T) & ((set<T>) -> boolean where T)',
    });
    // The operand kind selects the arm, and each arm solves its own `T`.
    expect(ce.box(['pick', ['List', 1, 2, 3]]).type.toString()).toBe('integer');
    expect(ce.box(['pick', ['Set', 1, 2]]).type.toString()).toBe('boolean');
    // An operand no arm admits: the diagnosis reports the INSTANTIATED
    // parameters, never a bare type variable.
    const bad = ce.box(['pick', ce.string('x')]);
    expect(bad.isValid).toBe(false);
    expect(bad.toString()).not.toContain('where');
    expect(bad.toString()).not.toContain('"T"');
  });

  test('an arm whose declared BOUND is violated is not viable', () => {
    const ce = scopedEngine;
    ce.declare('rv', {
      signature:
        '((T) -> T where T: indexed_collection) & ((set<number>) -> number)',
    });
    // The bounded arm takes the list; the ground arm takes the set.
    expect(ce.box(['rv', ['List', 1, 2]]).type.toString()).toBe(
      'vector<integer^2>'
    );
    expect(ce.box(['rv', ['Set', 1, 2]]).type.toString()).toBe('number');
  });

  test('the viable-arm JOIN feeding `joinParamAt` is GROUND', () => {
    const ce = scopedEngine;
    ce.declare('g', {
      signature: '((list<T>) -> T where T) & ((set<T>) -> T where T)',
    });
    // An inferable unknown operand keeps BOTH arms viable, with different
    // bindings. Narrowing consumes the join of the two INSTANTIATED arms, so
    // the symbol ends ground — never narrowed to a type variable.
    const e = ce.box(['g', 'zz']);
    expect(e.isValid).toBe(true);
    const inferred = e.op1.type.toString();
    expect(inferred).toBe('list<unknown> | set<unknown>');
    expect(inferred).not.toContain('T');
  });

  test('resolution is WRITE-FREE: the stored signature is unchanged', () => {
    const ce = scopedEngine;
    ce.declare('wf', {
      signature: '((list<T>) -> T where T) & ((set<T>) -> boolean where T)',
    });
    const def = ce.lookupDefinition('wf')!.operator!;
    const before = JSON.stringify(def.signature.type);
    ce.box(['wf', ['List', 1, 2, 3]]).type;
    ce.box(['wf', ['Set', 1, 2]]).type;
    ce.box(['wf', ce.string('x')]).type;
    expect(JSON.stringify(def.signature.type)).toBe(before);
    // The declared arms still carry their clauses (nothing was substituted in
    // place — instantiation is a pure rebuild).
    expect(def.signature.toString()).toBe(
      '((list<T>) -> T where T) & ((set<T>) -> boolean where T)'
    );
  });

  test('D11 — a ground arm beats an identical instantiated-generic arm, in EITHER declaration order', () => {
    // The arms are chosen so the winner is observable: their ARGUMENTS
    // coincide at an `integer` operand (the D11 tie), and only their results
    // differ.
    const GENERIC_FIRST = '((T) -> list<T> where T) & ((integer) -> string)';
    const GROUND_FIRST = '((integer) -> string) & ((T) -> list<T> where T)';
    for (const signature of [GENERIC_FIRST, GROUND_FIRST]) {
      const ce = fresh();
      ce.declare('tie', { signature });
      ce.declare('n', 'integer');
      ce.declare('m', 'integer<0..10>');
      // Ground wins the tie — the same answer both ways round. An `integer`
      // LITERAL ties as well: its type widens to `integer` at the solve
      // position, which is exactly the ground arm's parameter.
      expect(ce.box(['tie', 'n']).type.toString()).toBe('string');
      expect(ce.box(['tie', 5]).type.toString()).toBe('string');
      // Control: at an operand the generic arm instantiates STRICTLY more
      // specifically (`integer<0..10>` <: `integer`), D11 does not apply and
      // the generic arm wins — the tie-break is a tie-break only.
      expect(ce.box(['tie', 'm']).type.toString()).toBe('list<integer<0..10>>');
      // And where the ground arm does not apply at all, the generic one takes
      // the call.
      expect(ce.box(['tie', ce.string('a')]).type.toString()).toBe(
        'list<string>'
      );
    }
  });

  test('a generic overload set ROUND-TRIPS through declaration', () => {
    const ce = scopedEngine;
    const SIGNATURE =
      '((list<T>) -> T where T) & ((tuple<T, U>) -> U where T, U)';
    // The registration-time round-trip guard (`boxed-operator-definition.ts`)
    // re-parses the serialized signature and compares: an α-name-losing
    // serialization would throw here.
    expect(() => ce.declare('rt', { signature: SIGNATURE })).not.toThrow();
    expect(ce.lookupDefinition('rt')!.operator!.signature.toString()).toBe(
      SIGNATURE
    );
  });
});

describe('ARM-AWARE `at`-HANDLER CHECK (§6)', () => {
  test('mixed indexed / non-indexed arms register cleanly', () => {
    const ce = scopedEngine;
    expect(() =>
      ce.declare('mix', {
        signature:
          '((list<number>) -> list<number>) & ((set<number>) -> set<number>)',
        collection: collectionHandlers(),
      } as any)
    ).not.toThrow();
  });

  test('an `at` handler with NO possibly-indexed arm is an error', () => {
    const ce = scopedEngine;
    expect(() =>
      ce.declare('noidx', {
        signature: '(set<number>) -> set<number>',
        collection: collectionHandlers(),
      } as any)
    ).toThrow(/no arm of the signature .* can return an indexed collection/);
    // Without the `at` handler the same signature is fine.
    expect(() =>
      ce.declare('noidx2', {
        signature: '(set<number>) -> set<number>',
        collection: collectionHandlers(false),
      } as any)
    ).not.toThrow();
  });

  test('a BOUNDED variable result counts as possibly indexed (D6 bound-reading)', () => {
    const ce = scopedEngine;
    expect(() =>
      ce.declare('rev3', {
        signature: '(T) -> T where T: indexed_collection',
        collection: collectionHandlers(),
      } as any)
    ).not.toThrow();
    // ... and the check still discriminates: a non-indexed bound is refused.
    expect(() =>
      ce.declare('rev4', {
        signature: '(T) -> T where T: set<number>',
        collection: collectionHandlers(),
      } as any)
    ).toThrow(/no arm of the signature .* can return an indexed collection/);
  });
});

describe('A TYPE VARIABLE WHOSE BOUND RESTRICTS THE VALUES', () => {
  // The solver projects a literal to its tier (`5` to `finite_integer`),
  // which a bound such as `5` or `real<0..10>` refuses. Such a variable
  // binds the literal type of the operand instead.
  const ce = new ComputeEngine();
  ce.declare('f', '(x: T) -> T where T: 5');
  ce.declare('g', '(x: T) -> T where T: real<0..10>');
  ce.declare('k', '(x: T, y: T) -> T where T: real<0..10>');
  const typeOf = (e: unknown) => ce.box(e as any).type.toString();
  const isValid = (e: unknown) => ce.box(e as any).isValid;

  test('the literal of the bound is accepted', () => {
    expect(isValid(['f', 5])).toBe(true);
    expect(typeOf(['f', 5])).toBe('5');
  });

  test('a literal inside a ranged bound is accepted', () => {
    expect(isValid(['g', 3])).toBe(true);
    expect(typeOf(['g', 3])).toBe('3');
    expect(isValid(['g', 2.5])).toBe(true);
  });

  test('two literals inside the bound bind their union', () => {
    expect(isValid(['k', 3, 4])).toBe(true);
    expect(typeOf(['k', 3, 4])).toBe('3 | 4');
  });

  test('a literal outside the bound is refused', () => {
    expect(isValid(['f', 6])).toBe(false);
    expect(isValid(['g', 11])).toBe(false);
    expect(isValid(['k', 3, 40])).toBe(false);
  });

  test('a lift-admitted list binds the element, not the list', () => {
    // A broadcastable function maps over a list operand, so `T` denotes one
    // element. Binding `T` to the whole list made the result lift add a
    // second list level that the value does not have.
    // The flag binds `T` to the element; a `broadcastable<T>` parameter
    // binds it to the bound, a type that the value's type does not match.
    // This test pins the flag's route, so it keeps the deprecated flag and
    // silences its warning.
    const ce = scopedEngine;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    ce.declare('g', {
      signature: '(x: T) -> T where T: real<0..10>',
      broadcastable: true,
      evaluate: (ops) => ops[0],
    });
    warn.mockRestore();
    for (const arg of [
      ['List', 1, 2],
      ['List', ['List', 1, 2]],
    ]) {
      const expr = ce.box(['g', arg]);
      expect(expr.isValid).toBe(true);
      const value = expr.evaluate();
      expect(expr.type.toString()).toBe(value.type.toString());
    }
    expect(ce.box(['g', ['List', 1, 2]]).type.toString()).toBe(
      'vector<integer^2>'
    );
  });
});
