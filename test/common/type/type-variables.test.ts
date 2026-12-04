import { BoxedType } from '../../../src/common/type/boxed-type';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import { isSubtype } from '../../../src/common/type/subtype';
import {
  collectionElementType,
} from '../../../src/common/type/utils';
import {
  freeTypeVariables,
  inferTypeArguments,
  solveTypeArguments,
  substituteTypeVariables,
} from '../../../src/common/type/instantiate';
import type { FunctionSignature, Type } from '../../../src/common/type/types';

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

describe('PARSE / SERIALIZE ROUND TRIP', () => {
  // Every signature of §4.7, plus the effects-composed forms.
  const ROUND_TRIP = [
    '(T, T) -> T where T',
    '(list<T>) -> T where T',
    '(T?) -> list<T> where T',
    '(T?) -> list<T> where T: number',
    '(T+) -> list<T> where T',
    '(tuple<T, U>) -> tuple<U, T> where T, U',
    '(T) -> T where T: indexed_collection',
    '(T) -> T where T: number',
    '((T) -> boolean, (T) -> boolean) -> T where T',
    '((T) -> boolean, T) -> T where T',
    '((U) -> V, (T) -> U) -> (T) -> V where T, U, V',
    '(list<T>, (T) any -> U) -> list<U> where T: number, U',
    '(list<Elem>) -> Elem where Elem',
    '(broadcastable<T>) -> T where T',
    '(set<T>, dictionary<T>, record{x: T}) -> T where T',
    '(collection<T>, indexed_collection<T>) -> T where T',
    // A bound may itself be a signature: the dot terminates the clause.
    '(g: T) -> boolean where T: (real) -> real',
    // Overload set: per-arm clauses, parenthesized.
    '((list<T>) -> T where T) & ((set<T>) -> boolean where T)',
    // Effects compose with the clause (the specifier slot sits between the
    // argument list and the arrow).
    '(T) random -> T where T',
    '(T) pure -> T where T',
    '(T, U) random scope -> U where T, U',
    '(T) any -> T where T',
  ];

  test.each(ROUND_TRIP)('%s round-trips', (s) => {
    expect(typeToString(parseType(s))).toBe(s);
  });

  test('a quantified name shadows a known type name inside its arm', () => {
    const t = parseType('(integer) -> integer where integer');
    expect(typeToString(t)).toBe('(integer) -> integer where integer');
    expect((t as any).args[0].type).toEqual({
      kind: 'variable',
      name: 'integer',
    });
    // …and only inside its arm: the name is the primitive again afterwards.
    expect(parseType('(integer) -> integer')).toEqual({
      kind: 'signature',
      args: [{ type: 'integer' }],
      result: 'integer',
    });
  });

  test('the clause is represented on the signature', () => {
    expect(parseType('(T, U) -> T where T: number, U')).toMatchObject({
      kind: 'signature',
      typeParams: [{ name: 'T', bound: 'number' }, { name: 'U' }],
      args: [
        { type: { kind: 'variable', name: 'T' } },
        { type: { kind: 'variable', name: 'U' } },
      ],
      result: { kind: 'variable', name: 'T' },
    });
  });

  // Every signature of §4.7, plus the effects-composed forms.

  test('the author’s variable names are preserved (never canonicalized)', () => {
    expect(new BoxedType('(list<Widget>) -> Widget where Widget').toString()).toBe(
      '(list<Widget>) -> Widget where Widget'
    );
    expect(new BoxedType('(zz) -> zz where zz').toString()).toBe(
      '(zz) -> zz where zz'
    );
  });

  test('a stated `pure` on a polytype arrow survives serialize → parse', () => {
    const t = new BoxedType('(T) pure -> T where T');
    expect(t.toString()).toBe('(T) pure -> T where T');
    expect(t.effects).toEqual([]);
    const reparsed = new BoxedType(t.toString());
    expect(reparsed.effects).toEqual([]);
    expect(reparsed.toString()).toBe('(T) pure -> T where T');
  });

  test('a polytype records its effects contract', () => {
    // NOTE: §11 spells this row `(T) random -> U where T, U`, which its own
    // §4.1 result-reachability rule rejects (`U` occurs only in the result);
    // the reachable form is used instead.
    expect(new BoxedType('(T, U) random -> U where T, U').effects).toEqual([
      'random',
    ]);
    expect(new BoxedType('(T) -> T where T').effects).toBeUndefined();
  });

  test('isPolymorphic is set on the boxed type', () => {
    expect(new BoxedType('(T) -> T where T').isPolymorphic).toBe(true);
    expect(
      new BoxedType('((list<T>) -> T where T) & ((integer) -> integer)').isPolymorphic
    ).toBe(true);
    expect(new BoxedType('(integer) -> integer').isPolymorphic).toBe(false);
    expect(new BoxedType('number').isPolymorphic).toBe(false);
  });
});

describe('α-EQUIVALENCE (Poly <: Poly, rule 3)', () => {
  const equivalent: [string, string][] = [
    ['(T) -> T where T', '(U) -> U where U'],
    ['(T) -> T where T', '(T) -> T where T'],
    ['(T, U) -> T where T, U', '(U, T) -> U where U, T'],
    ['(list<T>) -> T where T', '(list<Elem>) -> Elem where Elem'],
    ['(T) -> T where T: number', '(U) -> U where U: number'],
    // `pure` and an absent effect specifier are the two spellings of the SAME
    // (empty) effect set — the generic path must not be stricter than the
    // ground one, which already treats them as equal.
    ['(T) pure -> T where T', '(U) -> U where U'],
    ['(T) pure -> T where T: number', '(T) -> T where T: number'],
    // The same letter in two arms of an overload set is two unrelated
    // variables: each arm renames independently.
    [
      '((list<T>) -> T where T) & ((set<T>) -> boolean where T)',
      '((list<A>) -> A where A) & ((set<B>) -> boolean where B)',
    ],
  ];
  test.each(equivalent)('%s ≡ %s', (a, b) => {
    expect(isSubtype(parseType(a), parseType(b))).toBe(true);
    expect(isSubtype(parseType(b), parseType(a))).toBe(true);
  });

  const different: [string, string][] = [
    // Different shape, not a renaming.
    ['(T, U) -> T where T, U', '(T, U) -> U where T, U'],
    ['(T, T) -> T where T', '(T, U) -> T where T, U'],
    // Bounds are compared STRUCTURALLY.
    ['(T) -> T where T: number', '(U) -> U where U: integer'],
    ['(T) -> T where T: number', '(U) -> U where U'],
    // Effects still compose (and still differ).
    ['(T) random -> T where T', '(U) -> U where U'],
  ];
  test.each(different)('%s ≢ %s', (a, b) => {
    expect(isSubtype(parseType(a), parseType(b))).toBe(false);
  });
});

describe('DIMENSIONED ACTUALS — the row reading of a matrix (subtype.ts)', () => {
  // A dimensioned rank-n list (n >= 2) is a collection of its rows, the
  // reading the runtime uses (`collectionElementType`: "the first element of
  // a matrix is its first row"), and `isSubtype` reads it the same way. The
  // older flat scalar-dtype reading (a matrix as a collection of its cells)
  // is gone since 2026-10-21 (`docs/plans/2026-10-21-list-element-tensor-cell.md`);
  // admitting only that reading is what made `(indexed_collection<T>, …)
  // where T` reject the very matrix operand whose element type pinned `T`.
  test('the peeled row reading is admitted', () => {
    const m = parseType('matrix<integer^(2x3)>');
    expect(typeToString(collectionElementType(m)!)).toBe('vector<integer^3>');
    expect(
      isSubtype(m, parseType('indexed_collection<vector<integer^3>>'))
    ).toBe(true);
    expect(isSubtype(m, parseType('collection<vector<integer^3>>'))).toBe(true);
  });

  test('the scalar-dtype reading is gone: a matrix is not a collection of its cells', () => {
    const m = parseType('matrix<integer^(2x3)>');
    expect(isSubtype(m, parseType('indexed_collection<integer>'))).toBe(false);
    expect(isSubtype(m, parseType('collection<integer>'))).toBe(false);
  });

  test('a 1-D list is unaffected — there is no dimension to peel', () => {
    const v = parseType('list<string^2>');
    expect(typeToString(collectionElementType(v)!)).toBe('string');
    expect(isSubtype(v, parseType('indexed_collection<string>'))).toBe(true);
    expect(isSubtype(v, parseType('indexed_collection<list<string>>'))).toBe(
      false
    );
  });

  test('the peel is ONE dimension, and the row shape still has to match', () => {
    const m = parseType('matrix<integer^(2x3)>');
    expect(
      isSubtype(m, parseType('indexed_collection<vector<integer^2>>'))
    ).toBe(false);
    expect(isSubtype(m, parseType('indexed_collection<string>'))).toBe(false);
    // Rank 3 peels to rank 2, not to the scalar-plus-one.
    const t3 = parseType('tensor<integer^(2x3x4)>');
    expect(
      isSubtype(t3, parseType('indexed_collection<matrix<integer^(3x4)>>'))
    ).toBe(true);
    expect(
      isSubtype(t3, parseType('indexed_collection<matrix<integer^(2x4)>>'))
    ).toBe(false);
  });
});

describe('FREE VARIABLES AND SUBSTITUTION', () => {
  test('a polytype has no free variables; an open type does', () => {
    expect([...freeTypeVariables(parseType('(T) -> T where T'))]).toEqual([]);
    expect([
      ...freeTypeVariables({
        kind: 'list',
        elements: { kind: 'variable', name: 'T' },
      } as Type),
    ]).toEqual(['T']);
    expect([...freeTypeVariables(parseType('(integer) -> integer'))]).toEqual(
      []
    );
  });

  test('substitution instantiates the arm and removes the clause', () => {
    const poly = parseType('(list<T>, T) -> T where T');
    expect(typeToString(substituteTypeVariables(poly, { T: 'integer' }))).toBe(
      '(list<integer>, integer) -> integer'
    );
  });

  test('a partial substitution keeps the remaining clause entries', () => {
    const poly = parseType('(T, (U) -> T) -> list<U> where T, U');
    expect(typeToString(substituteTypeVariables(poly, { U: 'string' }))).toBe(
      '(T, (string) -> T) -> list<string> where T'
    );
  });

  test('NO-MUTATION PIN: substitution never writes into a shared polytype', () => {
    // `parseType` interns (and deep-freezes) resolver-less results, so the two
    // parses hand back the SAME object — the one a definition would store.
    const a = parseType('(list<T>, T) -> T where T');
    const b = parseType('(list<T>, T) -> T where T');
    expect(a).toBe(b);
    const before = JSON.stringify(a);

    const instantiated = substituteTypeVariables(a, { T: 'integer' });
    expect(typeToString(instantiated)).toBe(
      '(list<integer>, integer) -> integer'
    );

    // The cached polytype is structurally unchanged, and still a polytype.
    expect(JSON.stringify(a)).toBe(before);
    expect(JSON.stringify(b)).toBe(before);
    expect(typeToString(a)).toBe('(list<T>, T) -> T where T');
    expect(instantiated).not.toBe(a);
  });
});

describe('REBUILD INVARIANT (typeParams alongside effects)', () => {
  test('reduction preserves both adjunct fields', () => {
    const t = parseType('(list<T>) random -> T where T');
    // `reduceType` runs on every union/intersection member; going through a
    // reduced intersection exercises it on the arm.
    const reduced = parseType(
      '((list<T>) random -> T where T) & ((set<U>) -> boolean where U)'
    );
    expect(typeToString(reduced)).toBe(
      '((list<T>) random -> T where T) & ((set<U>) -> boolean where U)'
    );
    expect(typeToString(t)).toBe('(list<T>) random -> T where T');
  });
});

//
// ────────────────────────────────────────────────────────────────────────────
// PHASE 2 — call-site inference (§4.3–§4.7, §5, §8, §11 of the design)
// ────────────────────────────────────────────────────────────────────────────
//

/** A fresh engine per test: declarations and inferred symbol types are
 * engine-global, and several rows below deliberately narrow a symbol. */

/** Solve `sig` (a polytype string) against ground actual type strings, and
 * report the substituted signature — or `FAIL` with the §8 detail lines. */
function solve(sig: string, actuals: string[], opts?: any): string {
  const arm = parseType(sig) as any;
  const r = solveTypeArguments(
    arm,
    actuals.map((a) => parseType(a)),
    opts
  );
  if (!r.matched) return 'NO MATCH';
  if (r.failures.length > 0)
    return `FAIL ${r.failures.map((f) => f.detail).join('; ')}`;
  return typeToString(substituteTypeVariables(arm, r.bindings));
}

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
  test('join of two lower bounds', () => {
    expect(solve('(T, T) -> T where T', ['integer', 'real'])).toBe(
      '(real, real) -> real'
    );
  });

  test('a non-inferable `unknown` ABSORBS (never raw `widen`)', () => {
    // `widen(unknown, integer)` is `integer`, which would OVERSTATE the result.
    expect(solve('(T, T) -> T where T', ['unknown', 'integer'])).toBe(
      '(unknown, unknown) -> unknown'
    );
  });

  test('only a TOP-LEVEL top type waives the declared bound (D8 provenance)', () => {
    // The D8 waiver exists because the GROUND path admits a top-typed operand
    // unconditionally (the unknown/`any` gate in `validateArguments`) — that
    // gate reads the WHOLE operand's type, so the waiver is for a bound
    // recorded at a bare-variable pattern, depth 0.
    for (const top of ['any', 'unknown']) {
      expect(solve('(T) -> T where T: indexed_collection', [top])).toBe(
        `(${top}) -> ${top}`
      );
      // NESTED under a constructor there is no such counterpart:
      // `isSubtype(tuple<any>, tuple<number>)` is false, so the bound is
      // enforced and the solve FAILS, exactly as the ground reading does.
      expect(
        solve('(tuple<T>) -> T where T: number', [`tuple<${top}>`])
      ).toMatch(/^FAIL .*is declared with bound `number`/);
      // The JOIN itself is unchanged — `T` still solves to the top type.
      expect(
        solvedVar('(tuple<T>) -> T where T: number', [`tuple<${top}>`], 'T')
      ).toBe(top);
    }
    // An UNBOUNDED variable is unaffected either way.
    expect(solve('(tuple<T>) -> T where T', ['tuple<any>'])).toBe(
      '(tuple<any>) -> any'
    );
  });

  test('element extraction from a list', () => {
    expect(solve('(list<T>) -> T where T', ['list<integer | string>'])).toBe(
      '(list<integer | string>) -> integer | string'
    );
  });

  test('S3 fallback — `unknown` when unbounded, the BOUND when bounded', () => {
    expect(solve('(T?) -> list<T> where T', [])).toBe(
      '(unknown?) -> list<unknown>'
    );
    expect(solve('(T?) -> list<T> where T: number', [])).toBe(
      '(number?) -> list<number>'
    );
    // Explicitly NOT `never` — an omitted optional must not type the result
    // "impossible".
    expect(solvedVar('(T?) -> list<T> where T', [], 'T')).not.toBe('never');
  });

  test('variadic fold — one bound per actual, all into the same variable', () => {
    expect(
      solve('(T+) -> list<T> where T', ['integer', 'real', 'rational'])
    ).toBe('(real+) -> list<real>');
  });

  test('tuple destructuring, two variables', () => {
    expect(
      solve('(tuple<T, U>) -> tuple<U, T> where T, U', [
        'tuple<integer, string>',
      ])
    ).toBe('(tuple<integer, string>) -> tuple<string, integer>');
  });

  test('bounded identity — the operand type VERBATIM, dimensions preserved', () => {
    expect(
      solve('(T) -> T where T: indexed_collection', ['matrix<integer^(2x3)>'])
    ).toBe('(matrix<integer^(2x3)>) -> matrix<integer^(2x3)>');
  });

  test('a violated DECLARED bound fails, naming the bound (§8)', () => {
    const r = solve('(T) -> T where T: indexed_collection', ['set<real>']);
    expect(r).toContain('FAIL');
    expect(r).toContain('bound `indexed_collection`');
    expect(r).toContain('set<real>');
  });

  test('§8 blame — a repeated variable blames the OFFENDING position', () => {
    /** The blamed operand index of the first bound failure. */
    const blame = (sig: string, actuals: string[]): number | undefined => {
      const arm = parseType(sig) as any;
      const r = solveTypeArguments(
        arm,
        actuals.map((a) => parseType(a))
      );
      return r.failures.find((f) => f.kind === 'bound')?.index;
    };
    // Under `(T, T) -> T` the JOIN violates the bound, but only ONE operand is
    // at fault: blaming the first PINNING position named the innocent one.
    expect(
      blame('(T, T) -> T where T: number', ['integer', 'matrix<integer^(2x2)>'])
    ).toBe(1);
    expect(
      blame('(T, T) -> T where T: number', ['matrix<integer^(2x2)>', 'integer'])
    ).toBe(0);
    // Deterministic: the EARLIEST individually-violating position, never the
    // last one, when several are at fault.
    expect(
      blame('(T, T) -> T where T: number', ['matrix<integer^(2x2)>', 'string'])
    ).toBe(0);
    expect(
      blame('(T, T, T) -> T where T: number', ['integer', 'real', 'string'])
    ).toBe(2);
    // A widening join (no union in sight) is blamed the same way: `real` is the
    // operand that does not fit `T: integer`.
    expect(blame('(T, T) -> T where T: integer', ['integer', 'real'])).toBe(1);
    // The single-position case is unchanged.
    expect(blame('(T) -> T where T: number', ['string'])).toBe(0);
    // NOTE: the "every contribution individually satisfies the bound but the
    // JOIN does not" case is NOT constructible — the join is a least upper
    // bound, so `A <: B` and `C <: B` imply `widen(A, C) <: B`. The
    // fall-back-to-`pinnedBy[0]` arm is therefore defensive only.
  });

  test('D10 — a LIFT-admitted operand at a bare variable binds its ELEMENT', () => {
    // RE-RULED 2026-08-04 (measured): the runtime MAPS at every lift-admitted
    // position, so the variable denotes ONE ELEMENT, not the whole actual.
    // Admission is still checked at the scalar base by the lift gate; the
    // call site's ordinary broadcast wrap puts the rank back, so a bare echo
    // still types `list<integer>` end to end (unwrap ∘ whole-bind ≡ wrap ∘
    // element-bind) while a variable-MENTIONING result no longer types one
    // rank too high.
    expect(
      solve('(T) -> T where T: number', ['list<integer>'], {
        lifted: () => true,
      })
    ).toBe('(integer) -> integer');
    // The peel goes to the LEAF, matching the rank the wrap re-adds.
    expect(
      solve('(T) -> tuple<T, T> where T: number', ['matrix<integer^(2x3)>'], {
        lifted: () => true,
      })
    ).toBe('(integer) -> tuple<integer, integer>');
    // Only the kinds a broadcast MAPS are peeled: a scalar contributes itself
    // (`broadcastable` = scalar-or-collection), and so do the admitted-but-
    // never-mapped kinds — a `set`, and an atomic `tuple`.
    expect(
      solve('(T) -> T where T: number', ['integer'], { lifted: () => true })
    ).toBe('(integer) -> integer');
    expect(
      solve('(T) -> T where T', ['set<integer>'], { lifted: () => true })
    ).toBe('(set<integer>) -> set<integer>');
    expect(
      solve('(T) -> T where T', ['tuple<integer, string>'], {
        lifted: () => true,
      })
    ).toBe('(tuple<integer, string>) -> tuple<integer, string>');
    // Without the lift flag the same call violates the declared bound.
    expect(solve('(T) -> T where T: number', ['list<integer>'])).toContain(
      'FAIL'
    );
  });

  test('compose — order-independent (2a fully before solve, then 2b)', () => {
    expect(
      solve('((U) -> V, (T) -> U) -> (T) -> V where T, U, V', [
        '(real) -> string',
        '(integer) -> real',
      ])
    ).toBe('((real) -> string, (integer) -> real) -> (integer) -> string');
    // The same problem with the operands (and the clause) reversed.
    expect(
      solve('((T) -> U, (U) -> V) -> (T) -> V where T, U, V', [
        '(integer) -> real',
        '(real) -> string',
      ])
    ).toBe('((integer) -> real, (real) -> string) -> (integer) -> string');
  });

  test('multi-callback upper bounds MEET', () => {
    expect(
      solvedVar(
        '((T) -> boolean, (T) -> boolean) -> T where T',
        ['(integer) -> boolean', '(real) -> boolean'],
        'T'
      )
    ).toBe('integer');
  });

  test('DISJOINT upper bounds fail (empty meet)', () => {
    const r = solve('((T) -> boolean, (T) -> boolean) -> T where T', [
      '(integer) -> boolean',
      '(string) -> boolean',
    ]);
    expect(r).toContain('FAIL');
    expect(r).toContain('incompatible requirements');
  });

  test('D8 — an absorbed `unknown` satisfies upper bounds PROVISIONALLY', () => {
    expect(
      solve('((T) -> boolean, T) -> T where T', [
        '(integer) -> boolean',
        'unknown',
      ])
    ).toBe('((unknown) -> boolean, unknown) -> unknown');
  });

  test('`never` is NEUTRAL in the bound join (the `Concat([], [1])` shape)', () => {
    expect(
      solvedVar(
        '(list<T>, list<T>) -> list<T> where T',
        ['list<never>', 'list<integer>'],
        'T'
      )
    ).toBe('integer');
    // …and all-`never` still solves to `never`, not to `unknown`.
    expect(
      solvedVar(
        '(list<T>, list<T>) -> list<T> where T',
        ['list<never>', 'list<never>'],
        'T'
      )
    ).toBe('never');
  });

  test('a ground constructor mismatch does not match', () => {
    expect(solve('(list<T>) -> T where T', ['set<real>'])).toBe('NO MATCH');
  });

  test('§4.4 — `broadcastable<T>` binds through all THREE shapes', () => {
    expect(solvedVar('(broadcastable<T>) -> T where T', ['integer'], 'T')).toBe(
      'integer'
    );
    expect(
      solvedVar('(broadcastable<T>) -> T where T', ['list<real>'], 'T')
    ).toBe('real');
    expect(
      solvedVar(
        '(broadcastable<T>) -> T where T',
        ['broadcastable<string>'],
        'T'
      )
    ).toBe('string');
  });

  test('`broadcastable<T>` with a bound that cannot hold a list: a call solves `T` from the cells inside the bound (CE-2187)', () => {
    const sig = '(broadcastable<T>) -> tuple<T, T> where T: number';
    const call = { cellsCheckedWhenApplied: true };
    const solved = (actual: string) => solve(sig, [actual], call);
    const atNumber = '(broadcastable<number>) -> tuple<number, number>';
    // A call applies the function to each cell and checks the cell there,
    // so the cells outside the bound do not refuse the argument.
    expect(solved('list<any>')).toBe(atNumber);
    expect(solved('any')).toBe(atNumber);
    expect(solved('collection<any>')).toBe(atNumber);
    expect(solved('list<number | string>')).toBe(atNumber);
    // An arm that the call does not map over gives no bound beside an arm
    // that it maps over.
    expect(solved('list<integer> | set<integer>')).toBe(
      '(broadcastable<integer>) -> tuple<integer, integer>'
    );
    // Cells inside the bound bind as they are.
    expect(solved('matrix<integer^(2x3)>')).toBe(
      '(broadcastable<integer>) -> tuple<integer, integer>'
    );
    // No cell inside the bound: the argument is refused.
    expect(solved('list<string>')).toMatch(/^FAIL /);
    expect(solved('set<integer>')).toMatch(/^FAIL /);
    expect(solved('string')).toMatch(/^FAIL /);
    // A cell type that names a tuple beside the bound: the call maps a
    // tuple cell over its components, which gives no error for that cell,
    // so the argument is refused.
    expect(solved('list<real | tuple<real, real>>')).toMatch(/^FAIL /);
    expect(solved('list<integer> | list<tuple<real, real>>')).toMatch(/^FAIL /);
    expect(solved('list<integer> | tuple<integer, integer>')).toMatch(/^FAIL /);
    // An argument that is a tuple or a list of tuples: the call maps each
    // tuple over its components, so `T` binds to the components (CE-2311).
    const atInteger = '(broadcastable<integer>) -> tuple<integer, integer>';
    expect(solved('tuple<integer, integer>')).toBe(atInteger);
    expect(solved('tuple<integer, tuple<integer, integer>>')).toBe(atInteger);
    expect(solved('list<tuple<integer, integer>>')).toBe(atInteger);
    expect(solved('tuple<string, string>')).toMatch(/^FAIL /);
    // The type of the call is not the tuple of the results for a collection,
    // an indexed collection or a `broadcastable` of tuples (CE-2315).
    expect(solved('indexed_collection<tuple<integer, integer>>')).toMatch(
      /^FAIL /
    );
    expect(solved('collection<tuple<integer, integer>>')).toMatch(/^FAIL /);
    expect(solved('broadcastable<tuple<integer, integer>>')).toMatch(/^FAIL /);
    expect(solve(sig, ['tuple<integer, integer>'])).toMatch(/^FAIL /);
    // Signature subtyping applies the function to no cell: the whole cell
    // type must satisfy the bound.
    expect(solve(sig, ['list<any>'])).toMatch(/^FAIL /);
    expect(solve(sig, ['list<integer>'])).toBe(
      '(broadcastable<integer>) -> tuple<integer, integer>'
    );
    // A `T` that can hold a list maps one rank: it binds to the rows.
    expect(
      solve(
        '(broadcastable<T>) -> T where T: value',
        ['matrix<integer^(2x3)>'],
        call
      )
    ).toBe('(broadcastable<vector<integer^3>>) -> vector<integer^3>');
  });

  test('`broadcastable<T>` with a bound that can hold a list: a call solves `T` from the part of the element inside the bound (CE-2311)', () => {
    const sig = '(broadcastable<T>) -> T where T: value';
    const call = { cellsCheckedWhenApplied: true };
    expect(solve(sig, ['list<any>'], call)).toBe(
      '(broadcastable<value>) -> value'
    );
    expect(solve(sig, ['any'], call)).toBe('(broadcastable<value>) -> value');
    expect(solve(sig, ['list<integer>'], call)).toBe(
      '(broadcastable<integer>) -> integer'
    );
    expect(
      solve(
        '(broadcastable<T>) -> T where T: real | list<real>',
        ['list<string>'],
        call
      )
    ).toMatch(/^FAIL /);
    // Signature subtyping applies the function to no element.
    expect(solve(sig, ['list<any>'])).toMatch(/^FAIL /);
  });

  test('a UNION actual distributes — every arm contributes a bound', () => {
    expect(
      solvedVar('(list<T>) -> T where T', ['list<integer> | list<string>'], 'T')
    ).toBe('integer | string');
  });

  test('dimensioned element extraction matches `collectionElementType`', () => {
    // ONE index into a `matrix<integer^(2x3)>` is a ROW (`integer^3`), not the
    // scalar `integer`. The solver mirrors `collectionElementType` exactly.
    expect(
      typeToString(collectionElementType(parseType('matrix<integer^(2x3)>'))!)
    ).toBe('vector<integer^3>');
    expect(
      solvedVar('(list<T>) -> T where T', ['matrix<integer^(2x3)>'], 'T')
    ).toBe('vector<integer^3>');
  });

  test('D10 waives ONLY the declared bound, not a positioned upper bound', () => {
    // The lift carve-out exists so the (collection) solution is not re-checked
    // against the SCALAR declared bound. An upper bound contributed
    // contravariantly by another position is a different constraint, and must
    // still be checked.
    const r = solve(
      '(T, (T) -> boolean) -> T where T: number',
      ['list<integer>', '(string) -> boolean'],
      { lifted: (i: number) => i === 0 }
    );
    expect(r).toContain('FAIL');
    expect(r).toContain('T <: string');
    // The bound itself is still waived: the plain lifted echo passes, and no
    // `bound` failure is reported. (The waiver stays load-bearing after the
    // 2026-08-04 element-bind re-ruling: the lift ADMISSION gate is looser
    // than the peel — it admits any could-be-collection operand, including
    // the never-mapped `set`/`tuple` kinds, whose whole-actual bound would
    // otherwise be blamed against the scalar declared bound.)
    expect(
      solve('(T) -> T where T: number', ['list<integer>'], {
        lifted: () => true,
      })
    ).toBe('(integer) -> integer');
    expect(
      solve('(T) -> T where T: number', ['set<string>'], {
        lifted: () => true,
      })
    ).not.toContain('FAIL');
    // …and a COMPATIBLE positioned upper bound still solves.
    expect(
      solve(
        '(T, (T) -> boolean) -> T where T: number',
        ['list<integer>', '(number) -> boolean'],
        { lifted: (i: number) => i === 0 }
      )
    ).toBe('(integer, (integer) -> boolean) -> integer');
  });

  test('`inferTypeArguments` returns null exactly when a constraint fails', () => {
    const ok = inferTypeArguments(parseType('(T, T) -> T where T') as any, [
      'integer',
      'real',
    ]);
    expect(ok && typeToString(ok.T)).toBe('real');
    expect(
      inferTypeArguments(
        parseType('(T) -> T where T: indexed_collection') as any,
        ['set<real>']
      )
    ).toBeNull();
    expect(
      inferTypeArguments(parseType('(list<T>) -> T where T') as any, [
        'set<real>',
      ])
    ).toBeNull();
  });

  test('the solver is WRITE-FREE: the arm is structurally unchanged', () => {
    const arm = parseType('(list<T>, T) -> T where T: number');
    const before = JSON.stringify(arm);
    solveTypeArguments(arm as any, [
      parseType('list<integer>'),
      parseType('real'),
    ]);
    expect(JSON.stringify(arm)).toBe(before);
  });
});

describe('§5 — `Poly <: Ground` (rule 1) accepts only a COMPLETE match', () => {
  const rows: [string, string, boolean][] = [
    ['(T) -> T where T', '(number) -> number', true],
    ['(list<T>) -> T where T', '(list<integer>) -> integer', true],
    ['(T) -> T where T', '(integer) -> number', true],
    // Result covariance violated after a successful argument instantiation.
    ['(T) -> T where T', '(integer) -> string', false],
    // Effects: a `random` polytype does not fit a pure ground arrow…
    ['(T) random -> T where T', '(integer) -> integer', false],
    // …but a pure one fits an effect-permitting arrow.
    ['(T) -> T where T', '(integer) random -> integer', true],
    // Arity shape.
    ['(T) -> T where T', '(integer, integer) -> integer', false],
    // A top type NESTED under a constructor does not waive the declared bound
    // (D8 is a TOP-LEVEL waiver): the ground reading needs
    // `tuple<any> <: tuple<number>`, which is false, so no instantiation fits.
    // There is no runtime re-check on this route, so admitting it would be
    // unsound rather than merely optimistic.
    ['(tuple<T>) -> T where T: number', '(tuple<any>) -> any', false],
    ['(tuple<T>) -> T where T: number', '(tuple<unknown>) -> unknown', false],
    // Unbounded: unchanged.
    ['(tuple<T>) -> T where T', '(tuple<any>) -> any', true],
  ];
  test.each(rows)('%s <: %s → %s', (a, b, expected) => {
    expect(isSubtype(parseType(a), parseType(b))).toBe(expected);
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

describe('phase 1: `FlatMap` — R-D2′ result inference', () => {
  const ARM = parseType(
    '(collection<T>, mapping: (T) any -> U) -> list where T, U'
  ) as FunctionSignature;

  it('the SOLVER binds `U` from the callback’s result, `T` from the source', () => {
    // R-D2′ at the constraint level: `U` comes from the slot's RESULT position
    // only, `T` from the source.
    const solved = solveTypeArguments(ARM, [
      parseType('list<integer>'),
      parseType('(string) -> list<string>'),
    ]);
    expect(typeToString(solved.bindings['T'])).toBe('integer');
    expect(typeToString(solved.bindings['U'])).toBe('list<string>');
    // The callback's `string` PARAMETER now DOES reach `T` at this level and
    // conflicts with the source's `integer`: Design E deleted the blanket
    // "callback parameters never constrain the solve" and moved the skip up
    // into `solveArm`, which drops an arrow-slot operand only when every
    // variable in the slot's parameters also occurs at a data position — the
    // FlatMap case (R-E3′, §12b item 1 of `docs/TYPE-SYSTEM.md`). The solver
    // sees both arguments directly and reports the conflict.
    expect(solved.failures).toEqual([
      {
        kind: 'upper',
        variable: 'T',
        solution: 'integer',
        expected: 'string',
        index: 1,
        pin: 'integer',
        detail:
          '`T` was solved to `integer` (from argument 1); this position requires `T <: string`',
      },
    ]);
  });
});

describe('Ground <: Poly (rule 2) is FALSE', () => {
  test.each([
    ['(integer) -> integer', '(T) -> T where T'],
    ['(number) -> number', '(T) -> T where T'],
    ['(list<integer>) -> integer', '(list<T>) -> T where T'],
  ])('%s is not a subtype of %s', (a, b) => {
    expect(isSubtype(parseType(a), parseType(b))).toBe(false);
    // NOTE (phase 2, D12): `BoxedType.matches` with a POLYMORPHIC PATTERN is
    // no longer `isSubtype` — it is the consistent existential
    // instantiate-and-check, so the same row answers `true` there. The two
    // predicates are pinned separately in "QUERY APIS" below; `isSubtype`
    // itself still implements rule 2.
    expect(new BoxedType(a).matches(b)).toBe(true);
  });

  test('rule 1 (Poly <: Ground) — instantiate-and-check (phase 2)', () => {
    expect(
      isSubtype(parseType('(T) -> T where T'), parseType('(number) -> number'))
    ).toBe(true);
    expect(
      isSubtype(
        parseType('(T) -> T where T'),
        parseType('(integer) -> integer')
      )
    ).toBe(true);
    // …and a polytype IS a function.
    expect(new BoxedType('(T) -> T where T').matches('function')).toBe(true);
  });
});

describe('DECLARATION-TIME VALIDATION (§7.2)', () => {
  test('result-only variable — unbounded AND bounded both reject', () => {
    expect(codeOf(() => new BoxedType('() -> list<T> where T'))).toBe(
      'unsolvable-type-variable'
    );
    expect(codeOf(() => new BoxedType('() -> list<T> where T: number'))).toBe(
      'unsolvable-type-variable'
    );
    expect(codeOf(() => new BoxedType('(integer) -> T where T'))).toBe(
      'unsolvable-type-variable'
    );
  });

  test('quantified but unused variable', () => {
    expect(codeOf(() => new BoxedType('(T) -> T where T, U'))).toBe(
      'unsolvable-type-variable'
    );
  });

  test('variable in an unsupported position', () => {
    // A UNION arm is no longer one of them (Rule U) — see
    // `union-position-polytypes.test.ts`.
    expect(new BoxedType('(T | string) -> T where T').isPolymorphic).toBe(true);
    expect(new BoxedType('(list<T | string>) -> T where T').isPolymorphic).toBe(true);
    expect(codeOf(() => new BoxedType('(T & number) -> T where T'))).toBe(
      'unsupported-variable-position'
    );
    expect(codeOf(() => new BoxedType('(!T) -> T where T'))).toBe(
      'unsupported-variable-position'
    );
    // Two OPEN arms stay rejected: nothing at a call site says which arm a
    // value took, so neither variable could be solved.
    expect(codeOf(() => new BoxedType('(T | U) -> tuple<T, U> where T, U'))).toBe(
      'unsupported-variable-position'
    );
  });

  test('a nested ARROW under a union is an ALLOWED position (Rule U)', () => {
    // Rule U supplied the inference rule this position was missing: a union
    // arm no longer forbids what it contains, so a nested arrow reached
    // through one is an ordinary nested arrow.
    expect(new BoxedType('(((T) -> T) | string) -> T where T').isPolymorphic).toBe(
      true
    );
    expect(
      new BoxedType('((integer) -> (T | string)) -> T where T').isPolymorphic
    ).toBe(true);
    // An INTERSECTION member still forbids what it contains, nested arrow or
    // not.
    expect(
      codeOf(() => new BoxedType('(list<((T) -> boolean) & string>) -> T where T'))
    ).toBe('unsupported-variable-position');
    // …and an ordinary nested arrow, reached from an allowed position, is
    // still accepted.
    expect(
      new BoxedType('(collection<T>, (T) any -> U) -> collection<U> where T, U')
        .isPolymorphic
    ).toBe(true);
    expect(
      new BoxedType('((U) -> V, (T) -> U) -> (T) -> V where T, U, V').isPolymorphic
    ).toBe(true);
  });

  test('non-ground bound (F-bounded, or referring to another variable)', () => {
    expect(codeOf(() => new BoxedType('(T) -> T where T: list<T>'))).toBe(
      'unsupported-variable-position'
    );
    expect(codeOf(() => new BoxedType('(T, U) -> T where U, T: list<U>'))).toBe(
      'unsupported-variable-position'
    );
  });

  test('a clause on a non-signature, or on a bare intersection', () => {
    expect(codeOf(() => new BoxedType('list<T> where T'))).toBe(
      'unsupported-variable-position'
    );
    expect(codeOf(() => new BoxedType('integer & string where T'))).toBe(
      'unsupported-variable-position'
    );
    expect(codeOf(() => new BoxedType('integer | string where T'))).toBe(
      'unsupported-variable-position'
    );
  });

  test('a NESTED clause — parameter, result, element or bound position', () => {
    expect(codeOf(() => new BoxedType('(((U) -> U where U)) -> T where T'))).toBe(
      'unsupported-variable-position'
    );
    expect(codeOf(() => new BoxedType('(T) -> ((U) -> U where U) where T'))).toBe(
      'unsupported-variable-position'
    );
    expect(
      codeOf(() => new BoxedType('(T) -> list<((U) -> U where U)> where T'))
    ).toBe('unsupported-variable-position');
    expect(codeOf(() => new BoxedType('(T) -> T where T: ((U) -> U where U)'))).toBe(
      'unsupported-variable-position'
    );
  });

  test('a free variable outside a function signature (object route)', () => {
    expect(codeOf(() => new BoxedType({ kind: 'variable', name: 'T' } as Type))).toBe(
      'unresolved-type-variable'
    );
    expect(
      codeOf(() =>
        new BoxedType({
          kind: 'signature',
          typeParams: [{ name: 'T' }],
          args: [{ type: { kind: 'variable', name: 'U' } }],
          result: { kind: 'variable', name: 'T' },
        } as Type)
      )
    ).toBe('unresolved-type-variable');
  });

  test('a quantified name does not leak out of its arm', () => {
    // The second arm does not quantify `T`, so `T` is an unknown type there.
    expect(
      codeOf(() => new BoxedType('((list<T>) -> T where T) & ((set<T>) -> boolean)'))
    ).toMatch(/Unknown type "T"/);
  });
});

describe('NO BEHAVIOR CHANGE FOR EXISTING TYPE STRINGS', () => {
  test('undeclared variable-looking names still throw, as today', () => {
    expect(() => new BoxedType('T')).toThrow();
    expect(() => new BoxedType('list<T>')).toThrow();
    expect(() => new BoxedType('(T) -> T')).toThrow();
  });

  test('a leading `<` is still a parse error', () => {
    expect(() => new BoxedType('<T>(T) -> T')).toThrow();
    expect(() => new BoxedType('<T>')).toThrow();
  });

  test('a malformed `where` clause is a parse error', () => {
    expect(() => new BoxedType('(T) -> T where')).toThrow(); // no variable name
    expect(() => new BoxedType('(T) -> T where T:')).toThrow(); // no bound
    expect(() => new BoxedType('(T) -> T where T, T')).toThrow(); // duplicate name
  });

  test('the legacy `forall` prefix reports the migration diagnostic', () => {
    expect(() => new BoxedType('forall T. (T) -> T')).toThrow(
      /prefix syntax was replaced by a trailing `where` clause/
    );
  });

  test('ordinary types are unaffected', () => {
    expect(new BoxedType('(number, boolean) -> string').toString()).toBe(
      '(number, boolean) -> string'
    );
    expect(new BoxedType('integer<0..10>').toString()).toBe('integer<0..10>');
    expect(new BoxedType('(real) random -> real').effects).toEqual(['random']);
  });
});
