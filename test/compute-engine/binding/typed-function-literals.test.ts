import { ComputeEngine } from '../../../src/compute-engine';
import {
  functionLiteralParameters,
  functionLiteralReturnType,
} from '../../../src/compute-engine/boxed-expression/function-literal';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';
import { typeToString } from '../../../src/common/type/serialize';

/**
 * Phase 1 of the typed-function-literals design
 * (docs/LANGUAGE-MODEL.md):
 * - the `Typed` ascription operator
 * - annotated `Function` parameters and return-type ascription
 * - named typed signatures from `type()`
 *
 * A fresh engine is used so that a pre-declared global `x` from another test
 * cannot affect parameter-binding inference.
 */

describe('Typed operator', () => {
  test('type-name symbol op2 is normalized to a string, not auto-declared', () => {
    const ce = new ComputeEngine();
    const t = ce.box(['Typed', 'x', 'integer']);
    // op2 normalized to a string literal
    expect(t.json).toEqual(['Typed', 'x', "'integer'"]);
    // `integer` (the type name) must NOT be auto-declared as a variable
    expect(ce.lookupDefinition('integer')).toBeUndefined();
  });

  test('ascription is transparent at evaluation', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Typed', ['Add', 2, 3], "'integer'"]).evaluate().json).toBe(
      5
    );
  });
});

describe('Annotated function literal — typing (§6.1, §6.2)', () => {
  test('acceptance: annotation reaches body inference (named integer signature)', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Add', 'x', 1],
      ['Typed', 'x', "'integer'"],
    ]);
    // The parameter is named and typed, and the inferred result is integer —
    // i.e. the annotation reached body inference, not `unknown`.
    expect(f.type.toString()).toBe('(x: integer) -> integer');
  });

  test('type-name symbol op2 accepted for a parameter', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Add', 'x', 1], ['Typed', 'x', 'integer']]);
    expect(f.type.toString()).toBe('(x: integer) -> integer');
    // normalized to a string in the canonical form
    expect(f.json).toEqual([
      'Function',
      ['Block', ['Add', 'x', 1]],
      ['Typed', 'x', "'integer'"],
    ]);
  });

  test('robust against a pre-declared global of the same name', () => {
    const ce = new ComputeEngine();
    // Pollute the global scope with `x`
    ce.box(['Typed', 'x', 'integer']);
    ce.lookupDefinition('x');
    const f = ce.box([
      'Function',
      ['Add', 'x', 1],
      ['Typed', 'x', "'integer'"],
    ]);
    expect(f.type.toString()).toBe('(x: integer) -> integer');
  });

  test('nested subexpression sees the annotation', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Add', ['Multiply', 'x', 2], 1],
      ['Typed', 'x', "'integer'"],
    ]);
    // The inner `x * 2` is typed from the integer annotation (integer),
    // not the broad `number` it would be for an unknown parameter.
    const mul = f.ops[0].ops[0].ops[0];
    expect(mul.type.toString()).toBe('integer');

    const untyped = ce.box(['Function', ['Add', ['Multiply', 'x', 2], 1], 'x']);
    const mulUntyped = untyped.ops[0].ops[0].ops[0];
    expect(mulUntyped.type.toString()).toBe('number');
  });

  test('return ascription is used verbatim (bypasses widening)', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Typed', ['Divide', 'x', 2], "'real'"],
      ['Typed', 'x', "'integer'"],
    ]);
    expect(f.type.toString()).toBe('(x: integer) -> real');
  });

  test('untyped literal is unchanged: widening case x + 1', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Add', 'x', 1], 'x']);
    expect(f.type.toString()).toBe('(x: unknown) -> number');
  });

  test('untyped literal is unchanged: widening case x / 2', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Divide', 'x', 2], 'x']);
    expect(f.type.toString()).toBe('(x: unknown) -> number');
  });

  test('an annotated param that proves finiteness suppresses the widening', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Divide', 'x', 2],
      ['Typed', 'x', "'integer'"],
    ]);
    // The widening exists because an UNKNOWN parameter may bind `∞`, making
    // a finite-numeric body claim unsound. Since the finite-by-default flip
    // the bare name `integer` excludes the infinities, so this parameter
    // cannot bind one and `x/2` keeps its finite claim. `x/2` is the product
    // `x · 1/2` of two rationals, so the claim is `rational`.
    expect(f.type.toString()).toBe('(x: integer) -> rational');
  });

  test('a param that does NOT prove finiteness still widens', () => {
    const ce = new ComputeEngine();
    // `number` admits `±∞`, `~oo` and NaN, so `x/2` may be non-finite.
    expect(
      ce
        .box(['Function', ['Divide', 'x', 2], ['Typed', 'x', "'number'"]])
        .type.toString()
    ).toBe('(x: number) -> number');
    // A bare (unannotated) parameter proves nothing and widens as before.
    expect(ce.box(['Function', ['Divide', 'x', 2], 'x']).type.toString()).toBe(
      '(x: unknown) -> number'
    );
  });
});

describe('Annotated function literal — canonical form (§4.2)', () => {
  test('MathJSON round-trips param annotation and return ascription', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Typed', ['Divide', 'x', 2], "'real'"],
      ['Typed', 'x', "'integer'"],
    ]);
    // The return ascription moves INSIDE the Block, wrapping the last statement;
    // the parameter annotation is preserved.
    expect(f.json).toEqual([
      'Function',
      ['Block', ['Typed', ['Multiply', ['Rational', 1, 2], 'x'], "'real'"]],
      ['Typed', 'x', "'integer'"],
    ]);
  });

  test('the body slot remains a scoped Block', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Typed', ['Add', 'x', 'y'], "'real'"],
      ['Typed', 'x', "'integer'"],
      'y',
    ]);
    const body = f.ops[0];
    expect(body.operator).toBe('Block');
    expect(body.isScoped).toBe(true);
  });
});

describe('Annotated function literal — application (values only, no enforcement)', () => {
  test('Apply of a typed lambda evaluates correctly', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Apply',
        ['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]],
        5,
      ])
      .evaluate();
    expect(r.json).toBe(6);
  });

  test('Map over a typed lambda evaluates correctly', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Map',
        ['Function', ['Multiply', 'x', 2], ['Typed', 'x', "'integer'"]],
        ['List', 1, 2, 3],
      ])
      .evaluate();
    // `Map` yields a lazy collection; materialize it for comparison.
    expect(r.toString()).toBe('[2,4,6]');
  });

  test('typed lambda applied to a mismatched value is enforced in strict mode', () => {
    // In strict mode (the default), a mismatched argument is now rejected —
    // see the Phase 2 describe block below. (Phase 1 used to beta-reduce this
    // to 3.5; that behavior now only holds in non-strict mode.)
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Apply',
        ['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]],
        2.5,
      ])
      .evaluate();
    expect(JSON.stringify(r.json)).toContain('incompatible-type');
  });
});

describe('Parameter checks during application', () => {
  const typedInc = ['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]];

  test('mistyped argument yields an incompatible-type error', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['Apply', typedInc, 2.5]).evaluate();
    // The error is the value of the application, as for a call of a named
    // function. The breadcrumb names the `Apply` and the position of the
    // argument in it.
    expect(r.json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'integer'", "'2.5'"],
      2.5,
      ['ErrorTrace', ['ErrorFrame', "'Apply'", 2]],
    ]);
  });

  test('diagnostic matches the named-Declare path', () => {
    const ce = new ComputeEngine();
    ce.declare('g', '(integer) -> any');
    const named = ce.box(['g', 2.5]);
    // The named-operator path produces the same incompatible-type ErrorCode.
    expect(named.json).toEqual([
      'g',
      [
        'Error',
        ['ErrorCode', "'incompatible-type'", "'integer'", "'2.5'"],
        2.5,
      ],
    ]);
  });

  test('valid call is unchanged', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Apply', typedInc, 5]).evaluate().json).toBe(6);
  });

  test('an unknown-typed argument waits until a value decides the annotation', () => {
    const ce = new ComputeEngine();
    // `q` is an undeclared symbol (type unknown). Its type does not show that
    // it fits `integer`, so it is not an error yet, and the application stays.
    const r = ce.box(['Apply', typedInc, 'q']).evaluate();
    expect(isFunction(r, 'Apply')).toBe(true);
    expect(r.isValid).toBe(true);
    ce.assign('q', 2);
    expect(r.evaluate().json).toBe(3);
  });

  test('an argument typed `any` waits until a value decides the annotation', () => {
    const ce = new ComputeEngine();
    ce.declare('h', 'any');
    const r = ce.box(['Apply', typedInc, 'h']).evaluate();
    expect(isFunction(r, 'Apply')).toBe(true);
    expect(r.isValid).toBe(true);
    ce.assign('h', 2);
    expect(r.evaluate().json).toBe(3);
  });

  test('Map over a typed lambda error-marks only the mismatched element', () => {
    const ce = new ComputeEngine();
    const m = ce.box(['Map', typedInc, ['List', 1, 2.5, 3]]).evaluate();
    const els = [...m.each()].map((el) => el.json);
    expect(els[0]).toBe(2);
    expect(JSON.stringify(els[1])).toContain('incompatible-type');
    expect(els[2]).toBe(4);
  });

  test('non-strict mode: no validation, mistyped argument beta-reduces', () => {
    const ce = new ComputeEngine();
    ce.strict = false;
    // Documents current behavior: no per-argument enforcement in non-strict
    // mode, so the mismatched value flows through the beta-reduction.
    expect(ce.box(['Apply', typedInc, 2.5]).evaluate().json).toBe(3.5);
  });

  test('untyped literal: behavior byte-identical (no validation attempted)', () => {
    const ce = new ComputeEngine();
    const untyped = ['Function', ['Add', 'x', 1], 'x'];
    expect(ce.box(['Apply', untyped, 2.5]).evaluate().json).toBe(3.5);
    expect(ce.box(['Apply', untyped, 5]).evaluate().json).toBe(6);
  });
});

describe('Currying preserves parameter annotations', () => {
  const typedAdd = [
    'Function',
    ['Add', 'x', 'y'],
    ['Typed', 'x', "'integer'"],
    ['Typed', 'y', "'real'"],
  ];

  test('curried literal keeps the remaining annotated parameter', () => {
    const ce = new ComputeEngine();
    const curried = ce.box(['Apply', typedAdd, 10]).evaluate();
    // The remaining parameter keeps its `real` annotation, and the result type
    // is unchanged by partial application (§6.5 point 3): the uncurried
    // literal is `(x: integer, y: real) -> real`, so the curried one is
    // `-> real` too. This previously read `-> number` because the curried
    // body's `_1` was not bound to the annotated declaration, so the return
    // type was inferred without the annotation visible and widened.
    expect(curried.type.toString()).toBe('(_1: real) -> real');
  });

  test('applying the remaining argument completes the computation', () => {
    const ce = new ComputeEngine();
    const curried = ce.box(['Apply', typedAdd, 10]).evaluate();
    expect(ce.box(['Apply', curried, 0.5]).evaluate().json).toBe(10.5);
  });

  test('a mistyped applied prefix errors during currying', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['Apply', typedAdd, 2.5]).evaluate();
    expect(r.operator).toBe('Error');
    expect(JSON.stringify(r.json)).toContain('incompatible-type');
  });

  test('a mistyped second argument on the curried literal errors', () => {
    const ce = new ComputeEngine();
    const curried = ce.box(['Apply', typedAdd, 10]).evaluate();
    const r = ce.box(['Apply', curried, ['String', 'hi']]).evaluate();
    expect(r.operator).toBe('Error');
    expect(JSON.stringify(r.json)).toContain('incompatible-type');
  });

  test('curried literal of a return-ascribed function keeps the return type', () => {
    const ce = new ComputeEngine();
    const f = [
      'Function',
      ['Typed', ['Add', 'x', 'y'], "'real'"],
      ['Typed', 'x', "'integer'"],
      ['Typed', 'y', "'integer'"],
    ];
    const curried = ce.box(['Apply', f, 10]).evaluate();
    // Partial application does not change the result type; the `real` return
    // ascription is re-attached to the curried literal.
    expect(curried.type.toString()).toBe('(_1: integer) -> real');
  });

  // CE-1264: a call of an ASSIGNED annotated literal with fewer arguments is
  // a partial application, as for a literal that annotates nothing.
  test('an assigned literal called with fewer arguments is a function', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'F',
      ce.box(['Function', ['Add', 'x', 'p'], 'x', ['Typed', 'p', "'real'"]])
    );
    const call = ce.box(['F', 1]);
    expect(call.json).toEqual(['F', 1]);
    expect(call.isValid).toBe(true);
    expect(call.type.toString()).toBe('(p: real) -> number');
    expect(ce.box(['Apply', ['F', 1], 2]).evaluate().json).toBe(3);
    // A call with no argument is a partial application too.
    expect(ce.box(['F']).json).toEqual(['F']);
    expect(ce.box(['Apply', ['F'], 1, 2]).evaluate().json).toBe(3);
  });

  test('a function that holds its arguments is not curried', () => {
    const ce = new ComputeEngine();
    ce.declare('H', {
      lazy: true,
      evaluate: ce.box([
        'Function',
        ['Add', 'a', 'b', 'k'],
        'a',
        'b',
        ['Optional', 'k', 2],
      ]),
    });
    const call = ce.box(['H', 1]);
    expect(call.type.toString()).toBe('error');
    expect(JSON.stringify(call.evaluate().json)).toContain('missing');
  });

  test('an assigned literal checks only the arguments that a partial call supplies', () => {
    const ce = new ComputeEngine();
    ce.assign('H', ce.box(typedAdd));
    expect(ce.box(['Apply', ['H', 10], 0.5]).evaluate().json).toBe(10.5);
    expect(JSON.stringify(ce.box(['H', 2.5]).json)).toContain(
      'incompatible-type'
    );
    const r = ce.box(['Apply', ['H', 10], ['String', 'hi']]).evaluate();
    expect(JSON.stringify(r.json)).toContain('incompatible-type');
    // A call with too many arguments is still an error.
    expect(JSON.stringify(ce.box(['H', 1, 2, 3]).json)).toContain(
      'unexpected-argument'
    );
  });

  test('a signature declared on the name keeps the missing-argument check', () => {
    const ce = new ComputeEngine();
    ce.declare('D', '(real, real) -> real');
    ce.assign('D', ce.box(['Function', ['Add', 'x', 'p'], 'x', 'p']));
    expect(JSON.stringify(ce.box(['D', 1]).json)).toContain('missing');
  });
});

describe('Annotated function literal — differentiation', () => {
  test('D of a typed single-param lambda uses the annotated variable', () => {
    const ce = new ComputeEngine();
    const d = ce
      .box([
        'D',
        ['Function', ['Power', 'x', 2], ['Typed', 'x', "'real'"]],
        'x',
      ])
      .evaluate();
    expect(d.toString()).toBe('2x');
  });
});

describe('Annotated function literal — serialization (§8, revised 2026-09-05)', () => {
  // A WRITTEN annotation round-trips through the LaTeX notation
  // `(x\colon integer)\mapsto …` (see `latex-syntax/typed-lambda-parameters`);
  // only an annotation that INFERENCE wrote is left out of the printed form
  // (`typed-lambda-inferred-annotations.test.ts`).
  test('LaTeX \\mapsto keeps a written parameter annotation', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Add', 'x', 1],
      ['Typed', 'x', "'integer'"],
    ]);
    expect(f.latex).toBe('(x\\colon integer)\\mapsto x+1');
  });

  test('ASCII-math drops the parameter annotation', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Add', 'x', 1],
      ['Typed', 'x', "'integer'"],
    ]);
    expect(f.toString()).toBe('(x) => x + 1');
  });
});

describe('Shorthand literals are unaffected', () => {
  test('["Add", "_", 1] is unchanged', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Add', '_', 1]);
    expect(f.json).toEqual(['Add', '_', 1]);
    expect(f.type.toString()).toBe('number');
  });
});

describe('Signatures derived from annotated function literals', () => {
  const typedInc = ['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]];

  test('assigning an annotated literal derives an explicit operator signature', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(typedInc));
    // The operator signature carries the annotated param type AND the ascribed
    // (inferred) return type; the signature is no longer inferred.
    expect(ce.box('f').type.toString()).toBe('(x: integer) -> integer');
    const def = ce.lookupDefinition('f')!;
    expect((def as any).operator.inferredSignature).toBe(false);
  });

  test('calls validate exactly as the Declare workaround does', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(typedInc));
    // A mistyped argument surfaces the same incompatible-type marker as the
    // named `Declare(f, "(integer) -> any", …)` side channel.
    expect(ce.box(['f', 2.5]).json).toEqual([
      'f',
      [
        'Error',
        ['ErrorCode', "'incompatible-type'", "'integer'", "'2.5'"],
        2.5,
      ],
    ]);
    // A well-typed argument evaluates.
    expect(ce.box(['f', 3]).evaluate().json).toBe(4);
  });

  test('a return ascription flows into the derived signature', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box([
        'Function',
        ['Typed', ['Divide', 'x', 2], "'real'"],
        ['Typed', 'x', "'integer'"],
      ])
    );
    expect(ce.box('f').type.toString()).toBe('(x: integer) -> real');
  });

  test('an untyped literal keeps an inferred signature (pinned behavior)', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(['Function', ['Add', 'x', 1], 'x']));
    expect(ce.box('f').type.toString()).toBe('(x: unknown) -> number');
    const def = ce.lookupDefinition('f')!;
    expect((def as any).operator.inferredSignature).toBe(true);
    // No apply-time validation: a mixed-type argument is not error-marked, and
    // the body beta-reduces (return-type narrowing still works).
    expect(ce.box(['f', 2.5]).json).toEqual(['f', 2.5]);
    expect(ce.box(['f', 3]).evaluate().json).toBe(4);
  });
});

describe('Function annotations and declared signatures', () => {
  test('bare literal assigned to a return-typed declaration no longer throws', () => {
    const ce = new ComputeEngine();
    ce.declare('f', '(integer) -> integer');
    // Previously threw at boxed-value-definition.ts (weak `number` inference vs
    // declared `integer`). The declared return is now ascribed onto the literal.
    expect(() =>
      ce.assign('f', ce.box(['Function', ['Add', 'x', 1], 'x']))
    ).not.toThrow();
    // The declared signature is kept verbatim.
    expect(ce.box('f').type.toString()).toBe('(integer) -> integer');
    expect(ce.box(['f', 2.5]).json).toEqual([
      'f',
      [
        'Error',
        ['ErrorCode', "'incompatible-type'", "'integer'", "'2.5'"],
        2.5,
      ],
    ]);
    expect(ce.box(['f', 3]).evaluate().json).toBe(4);
  });

  test('param-annotated literal (no return ascription) reconciles too', () => {
    const ce = new ComputeEngine();
    ce.declare('f', '(integer) -> integer');
    expect(() =>
      ce.assign(
        'f',
        ce.box(['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]])
      )
    ).not.toThrow();
    expect(ce.box('f').type.toString()).toBe('(integer) -> integer');
    expect(ce.box(['f', 2.5]).json).toEqual([
      'f',
      [
        'Error',
        ['ErrorCode', "'incompatible-type'", "'integer'", "'2.5'"],
        2.5,
      ],
    ]);
    expect(ce.box(['f', 3]).evaluate().json).toBe(4);
  });

  test('Declare(f, type, value) evaluate path reconciles (03e57cc3 shape, real return)', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Declare',
      'f',
      "'(integer) -> integer'",
      ['Function', ['Add', 'x', 1], 'x'],
    ]).evaluate();
    expect(ce.box('f').type.toString()).toBe('(integer) -> integer');
    expect(ce.box(['f', 2.5]).json).toEqual([
      'f',
      [
        'Error',
        ['ErrorCode', "'incompatible-type'", "'integer'", "'2.5'"],
        2.5,
      ],
    ]);
    expect(ce.box(['f', 3]).evaluate().json).toBe(4);
  });

  test('declare-with-value ({type, value}) reconciles', () => {
    const ce = new ComputeEngine();
    ce.declare('f', {
      type: '(integer) -> integer',
      value: ce.box(['Function', ['Add', 'x', 1], 'x']),
    });
    expect(ce.box('f').type.toString()).toBe('(integer) -> integer');
    expect(ce.box(['f', 3]).evaluate().json).toBe(4);
  });

  test('an author-supplied return ascription is respected (not overridden)', () => {
    const ce = new ComputeEngine();
    ce.declare('f', '(integer) -> integer');
    // The literal already ascribes `integer`; reconciliation leaves it alone.
    ce.assign(
      'f',
      ce.box([
        'Function',
        ['Typed', ['Add', 'x', 1], "'integer'"],
        ['Typed', 'x', "'integer'"],
      ])
    );
    expect(ce.box('f').type.toString()).toBe('(integer) -> integer');
    expect(ce.box(['f', 3]).evaluate().json).toBe(4);
  });

  test('a genuine param conflict is still rejected (assign path)', () => {
    const ce = new ComputeEngine();
    ce.declare('f', '(string) -> string');
    // Declared param `string` vs literal param `integer` cannot be reconciled
    // by return ascription: the compatibility check rejects it.
    expect(() =>
      ce.assign(
        'f',
        ce.box(['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]])
      )
    ).toThrow();
  });

  test('a genuine param conflict is still rejected (Declare-evaluate path)', () => {
    const ce = new ComputeEngine();
    // The OPERATOR route does not throw: errors are values for a program. The
    // rejection surfaces as an `incompatible-type` Error value (the host
    // `ce.assign` above keeps throwing).
    const r = ce
      .box([
        'Declare',
        'f',
        "'(string) -> string'",
        ['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]],
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.op1.op1.string).toBe('incompatible-type');
  });

  test('Tycho 19.1 — a tuple-param declaration stays enforced after `:=` registration', () => {
    const ce = new ComputeEngine();
    ce.declare('f', '(tuple<number, number>) -> unknown');
    // Register the body via the `:=` parse route. (The body scales the point:
    // a `Tuple` argument binds ATOMICALLY — never mapped over its components —
    // so `x + 1` would be the documented `scalar + tuple` rejection.)
    ce.parse('f(x) \\coloneq 2x').evaluate();
    // The declared PARAMETER is authoritative and preserved; the `unknown`
    // RESULT is a placeholder the body's inference refines (2026-08-15
    // placeholder-signature ruling), with the body typed under the declared
    // parameter types (2026-09-26): `2x` of a point is a point.
    expect(ce.box('f').type.toString()).toBe(
      '(tuple<number, number>) -> tuple<number, number>'
    );
    // A scalar call still type-errors (tuple required)…
    expect(ce.box(['f', 3]).json).toEqual([
      'f',
      [
        'Error',
        ['ErrorCode', "'incompatible-type'", "'tuple<number, number>'", "'3'"],
        3,
      ],
    ]);
    // …and a tuple call evaluates: the point binds whole and scales
    // component-wise (not the pre-atomic `[6,8]` List of per-component calls).
    expect(ce.parse('f((3, 4))').evaluate().toString()).toBe('(6, 8)');
  });

  test('an over-arity literal is rejected (assign path)', () => {
    const ce = new ComputeEngine();
    ce.declare('f', '(number) -> number');
    // The literal takes two parameters but the declared signature accepts one.
    // Function subtyping would otherwise treat this as assignable, so the
    // reconciliation rejects it explicitly rather than storing a body that
    // partial-applies on a declared-arity call.
    expect(() =>
      ce.assign('f', ce.box(['Function', ['Add', 'x', 'y'], 'x', 'y']))
    ).toThrow();
  });

  test('an over-arity literal is rejected (`:=` parse path)', () => {
    const ce = new ComputeEngine();
    ce.declare('f', '(number) -> number');
    expect(() => ce.parse('f(x, y) \\coloneq x + y').evaluate()).toThrow();
  });

  test('an over-arity literal is rejected (declare-with-value path)', () => {
    const ce = new ComputeEngine();
    // `ce.declare(id, { type, value })` reconciles the literal against the
    // declared signature. The 2-parameter literal cannot service a declared
    // 1-arity call, so the declaration is rejected rather than silently stored.
    expect(() =>
      ce.declare('f', {
        type: '(number) -> number',
        value: ce.box(['Function', ['Add', 'x', 'y'], 'x', 'y']),
      })
    ).toThrow();
  });

  test('an over-arity literal is rejected (`Declare` operator surface)', () => {
    const ce = new ComputeEngine();
    // The fresh-declaration branch of the `Declare` operator routes through
    // `ce.declare` and must reject the over-arity literal too.
    expect(() =>
      ce
        .box([
          'Declare',
          'f',
          "'(number) -> number'",
          ['Function', ['Add', 'x', 'y'], 'x', 'y'],
        ])
        .evaluate()
    ).toThrow();
  });

  test('a fixed-arity literal is rejected against an optional-arg signature', () => {
    const ce = new ComputeEngine();
    // `(number, number?) -> number` permits both `f(1)` and `f(1, 2)`. A
    // 2-parameter fixed-arity literal cannot service the 1-arity call (it would
    // partial-apply), so the declaration is a genuine conflict.
    ce.declare('f', '(number, number?) -> number');
    expect(() =>
      ce.assign('f', ce.box(['Function', ['Add', 'x', 'y'], 'x', 'y']))
    ).toThrow();
  });

  test('a fixed-arity literal is rejected against a variadic signature', () => {
    const ce = new ComputeEngine();
    // A variadic declaration accepts arbitrarily many call arities; a
    // fixed-arity literal can only service one, so it is rejected.
    ce.declare('f', '(number+) -> number');
    expect(() =>
      ce.assign('f', ce.box(['Function', ['Add', 'x', 'y'], 'x', 'y']))
    ).toThrow();
  });

  test('an exact-arity literal against an exact declared signature is accepted', () => {
    const ce = new ComputeEngine();
    ce.declare('f', '(number, number) -> number');
    expect(() =>
      ce.assign('f', ce.box(['Function', ['Add', 'x', 'y'], 'x', 'y']))
    ).not.toThrow();
    expect(ce.box(['f', 3, 4]).evaluate().toString()).toBe('7');
  });

  // Tycho 19.1 — the OBJECT-form declaration `ce.declare(f, { signature })`
  // creates an OPERATOR definition (vs the string form's VALUE definition).
  // Declare-then-assign must reconcile the operator slot the same way, so the
  // two documented spellings are observably equivalent.
  test('object-form declare preserves the signature after `:=` (operator slot)', () => {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: '(tuple<number, number>) -> unknown' });
    ce.parse('f(x) \\coloneq 2x').evaluate();
    // Declared PARAMETER preserved (authoritative); the placeholder result
    // refines to the body's inference (2026-08-15 ruling), under the
    // declared parameter types (2026-09-26): `2x` of a point is a point.
    expect(ce.box('f').type.toString()).toBe(
      '(tuple<number, number>) -> tuple<number, number>'
    );
    // Scalar call still type-errors (tuple required)…
    expect(ce.box(['f', 3]).json).toEqual([
      'f',
      [
        'Error',
        ['ErrorCode', "'incompatible-type'", "'tuple<number, number>'", "'3'"],
        3,
      ],
    ]);
    // …and a tuple call evaluates (the point binds atomically and scales).
    expect(ce.parse('f((3, 4))').evaluate().toString()).toBe('(6, 8)');
  });

  test('object-form declare preserves the signature after ce.assign (operator slot)', () => {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: '(tuple<number, number>) -> unknown' });
    ce.assign('f', ce.box(['Function', ['Multiply', 2, 'x'], 'x']));
    // Parameter preserved; placeholder result refined (2026-08-15 ruling)
    // under the declared parameter types (2026-09-26).
    expect(ce.box('f').type.toString()).toBe(
      '(tuple<number, number>) -> tuple<number, number>'
    );
    expect(ce.box(['f', 3]).json).toEqual([
      'f',
      [
        'Error',
        ['ErrorCode', "'incompatible-type'", "'tuple<number, number>'", "'3'"],
        3,
      ],
    ]);
    expect(ce.parse('f((3, 4))').evaluate().toString()).toBe('(6, 8)');
  });

  test('object-form and string-form are byte-identical after `:=` (equivalence)', () => {
    const decl = '(tuple<number, number>) -> unknown';
    const cs = new ComputeEngine();
    cs.declare('f', decl);
    cs.parse('f(x) \\coloneq 2x').evaluate();
    const co = new ComputeEngine();
    co.declare('f', { signature: decl });
    co.parse('f(x) \\coloneq 2x').evaluate();
    expect(co.box('f').type.toString()).toBe(cs.box('f').type.toString());
    expect((co.lookupDefinition('f') as any).value.value.json).toEqual(
      (cs.lookupDefinition('f') as any).value.value.json
    );
  });

  test('object-form: an over-arity literal is rejected', () => {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: '(number) -> number' });
    expect(() =>
      ce.assign('f', ce.box(['Function', ['Add', 'x', 'y'], 'x', 'y']))
    ).toThrow();
    const ce2 = new ComputeEngine();
    ce2.declare('f', { signature: '(number) -> number' });
    expect(() => ce2.parse('f(x, y) \\coloneq x + y').evaluate()).toThrow();
  });

  test('object-form: a declared `unknown` return accepts the inferred body', () => {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: '(number) -> unknown' });
    ce.parse('f(x) \\coloneq x + 1').evaluate();
    // The declared `unknown` return is a placeholder: it accepts the literal's
    // concrete inferred body AND refines to it (2026-08-15 ruling).
    expect(ce.box('f').type.toString()).toBe('(number) -> number');
    expect(ce.box(['f', 3]).evaluate().json).toBe(4);
  });

  test('object-form: a declared concrete return stays pinned and is enforced', () => {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: '(integer) -> integer' });
    ce.parse('f(x) \\coloneq x + 1').evaluate();
    expect(ce.box('f').type.toString()).toBe('(integer) -> integer');
    expect(ce.box(['f', 2.5]).json).toEqual([
      'f',
      [
        'Error',
        ['ErrorCode', "'incompatible-type'", "'integer'", "'2.5'"],
        2.5,
      ],
    ]);
    expect(ce.box(['f', 3]).evaluate().json).toBe(4);
  });

  test('an inferred-signature operator def is still replaced (not reconciled)', () => {
    const ce = new ComputeEngine();
    // Assigning a literal to an undeclared name creates an OPERATOR def with an
    // INFERRED signature. A subsequent assignment freely replaces it (today's
    // behavior) — reconciliation applies only to explicitly-declared signatures.
    ce.assign('f', ce.box(['Function', ['Power', 'x', 2], 'x']));
    expect((ce.lookupDefinition('f') as any).operator.inferredSignature).toBe(
      true
    );
    expect(() =>
      ce.assign('f', ce.box(['Function', ['Add', 'x', 'y'], 'x', 'y']))
    ).not.toThrow();
    expect(ce.box('f').type.toString()).toBe(
      '(x: unknown, y: unknown) -> number'
    );
    expect(ce.box(['f', 3, 4]).evaluate().json).toBe(7);
  });

  test('the `any`-return workaround stores the literal unchanged', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Declare',
      'f',
      "'(integer) -> any'",
      ['Function', ['Add', 'x', 1], ['Typed', 'x', "'integer'"]],
    ]).evaluate();
    // Declared result `any` already matches the inferred body: no ascription is
    // added, so the stored value is not wrapped in a `Typed` marker.
    const def = ce.lookupDefinition('f')!;
    expect((def as any).value.value.json).toEqual([
      'Function',
      ['Block', ['Add', 'x', 1]],
      ['Typed', 'x', "'integer'"],
    ]);
    expect(ce.box('f').type.toString()).toBe('(integer) -> any');
  });
});

describe('BoxedOperatorDefinition.lambda — public function-body accessor', () => {
  test('exposes parameters and body of a user-defined function', () => {
    const ce = new ComputeEngine();
    ce.parse('f(x) := x^2 + 1').evaluate();
    const def = ce.lookupDefinition('f')!;
    expect('operator' in def).toBe(true);
    const lambda = (def as any).operator.lambda;
    expect(lambda).toBeDefined();
    // Bare parameter: name preserved, type undefined.
    expect(lambda.parameters).toEqual([{ name: 'x', type: undefined }]);
    // Body is a boxed expression ready to traverse.
    expect(lambda.body.toString()).toBe('{x^2 + 1}');
  });

  test('surfaces annotated parameter types and multiple parameters', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.box(['Function', ['Add', 'x', 1], ['Typed', 'x', 'integer']])
    );
    ce.parse('m := (u, v) \\mapsto u \\cdot v').evaluate();

    const g = (ce.lookupDefinition('g') as any).operator.lambda;
    expect(g.parameters).toEqual([{ name: 'x', type: 'integer' }]);

    const m = (ce.lookupDefinition('m') as any).operator.lambda;
    expect(m.parameters).toEqual([
      { name: 'u', type: undefined },
      { name: 'v', type: undefined },
    ]);
    expect(m.body.toString()).toBe('{u * v}');
  });

  test('is undefined for a built-in operator', () => {
    const ce = new ComputeEngine();
    const sin = ce.lookupDefinition('Sin')!;
    expect((sin as any).operator.lambda).toBeUndefined();
  });

  // A function declared with a MathJSON `evaluate` handler stores its literal
  // in `form:'raw'` (non-canonical). The accessor must still return the SAME
  // shape as the parse/assign route — a canonical scoped `Block` body — so a
  // consumer can use the body in arithmetic without tripping the "cannot be
  // used in arithmetic operations" asserts.
  test('returns a canonical scoped body for a MathJSON-declared function', () => {
    const ce = new ComputeEngine();
    ce.declare('g', {
      signature: '(number)->number',
      evaluate: ['Function', ['Add', 'x', 1], 'x'],
    });
    const lambda = (ce.lookupDefinition('g') as any).operator.lambda;
    expect(lambda).toBeDefined();
    expect(lambda.parameters).toEqual([{ name: 'x', type: undefined }]);
    // Same shape as the parse route: canonical, scoped Block.
    expect(lambda.body.operator).toBe('Block');
    expect(lambda.body.isCanonical).toBe(true);
    expect(lambda.body.toString()).toBe('{x + 1}');
    // The body is usable in arithmetic (no assert).
    expect(lambda.body.add(ce.box(2)).toString()).toBe('{x + 1} + 2');
  });

  // Both declaration routes must yield an identical public view.
  test('MathJSON-declared and parse-declared functions expose the same shape', () => {
    const ce = new ComputeEngine();
    ce.declare('gg', {
      signature: '(number)->number',
      evaluate: ['Function', ['Add', 'x', 1], 'x'],
    });
    ce.parse('k(x) := x + 1').evaluate();
    const g = (ce.lookupDefinition('gg') as any).operator.lambda;
    const h = (ce.lookupDefinition('k') as any).operator.lambda;
    expect(g.parameters).toEqual(h.parameters);
    expect(g.body.toString()).toBe(h.body.toString());
    expect(g.body.operator).toBe(h.body.operator);
    expect(g.body.isCanonical).toBe(h.body.isCanonical);
  });
});

describe('Signature-string sugar (§3.2/§10)', () => {
  test('desugars into the structural form', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Divide', 'x', 2],
      "'(x: integer) -> real'",
    ]);
    // Identical canonical form to the explicit `Typed` spelling: the return
    // ascription moves inside the Block, params get `Typed` wrappers.
    expect(f.json).toEqual([
      'Function',
      ['Block', ['Typed', ['Multiply', ['Rational', 1, 2], 'x'], "'real'"]],
      ['Typed', 'x', "'integer'"],
    ]);
  });

  test('an unknown result type stays unannotated', () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['Add', 'x', 1],
      "'(x: integer) -> unknown'",
    ]);
    const body = f.ops[0];
    expect(body.operator).toBe('Block');
    expect(body.ops[body.nops - 1].operator).not.toBe('Typed');
  });

  test('a nullary signature annotates the return only', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Add', 1, 2], "'() -> integer'"]);
    expect(f.nops).toBe(1); // body only, no params
    expect(ce.box(['Apply', f]).evaluate().json).toEqual(3);
  });

  test('an unnamed argument falls through to the standard param error', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Add', 'x', 1], "'(integer) -> real'"]);
    expect(f.ops[1].operator).toBe('Error');
  });

  test('a variadic signature falls through to the standard param error', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', 'xs', "'(xs: number+) -> number'"]);
    expect(f.ops[1].operator).toBe('Error');
  });

  test('a sugared function evaluates and types like the explicit form', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'halve',
      ce.box(['Function', ['Divide', 'x', 2], "'(x: integer) -> real'"])
    );
    expect(ce.box(['halve', 7]).evaluate().json).toEqual(['Rational', 7, 2]);
    expect(ce.box(['halve', 7]).type.toString()).toBe('real');
  });
});

//
// A type operand is stored as TEXT, but a name declared with `ce.declareType()`
// inside a pushed scope only resolves while that scope is current. A literal
// outlives it whenever it escapes — assigned outward, returned, stored in a
// collection — and every later read re-parses the text from wherever the
// reader stands. Before the fix that re-parse threw `Unknown type` and the
// annotation silently read as ABSENT, so apply-time enforcement (§6.4), which
// is gated on "carries at least one annotated parameter", stopped firing.
//
// Same hazard, same fix as the operator-definition signature
// (`boxed-operator-definition.ts`, "assembled as a Type OBJECT, never as a
// string that is re-parsed"): the resolution is carried rather than
// round-tripped through text.
//
describe('Annotations naming a SCOPE-LOCAL type survive the scope', () => {
  test('a parameter annotation still reads after the declaring scope popped', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declareType('inner', 'tuple<number, number>', { alias: true });
    const f = ce.box(['Function', 1, ['Typed', 'p', "'inner'"]]);
    ce.popScope();
    const [p] = functionLiteralParameters(f);
    expect(p.name).toBe('p');
    expect(p.type && typeToString(p.type)).toBe('inner');
  });

  test('a return ascription still reads after the declaring scope popped', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declareType('ret', 'tuple<number, number>', { alias: true });
    const f = ce.box(['Function', ['Typed', 1, "'ret'"], 'x']);
    ce.popScope();
    const t = functionLiteralReturnType(f);
    expect(t && typeToString(t)).toBe('ret');
  });

  test('a name re-used by a sibling scope: each annotation keeps its own record', () => {
    // A sibling scope declares its own `dup`; the annotation of the first
    // scope keeps the record it resolved (rule C3 of the scoped-types design).
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declareType('dup', 'tuple<number, number>', { alias: true });
    const a = ce.box(['Function', 1, ['Typed', 'p', "'dup'"]]);
    ce.popScope();
    ce.pushScope();
    ce.declareType('dup', 'string', { alias: true });
    const b = ce.box(['Function', 1, ['Typed', 'p', "'dup'"]]);
    ce.popScope();
    expect(functionLiteralParameters(b)[0].type).toBeDefined();
    const defOf = (f: ReturnType<ComputeEngine['box']>) => {
      const t = functionLiteralParameters(f)[0].type;
      return typeof t === 'object' && t.kind === 'reference'
        ? typeToString(t.def!)
        : undefined;
    };
    // The original annotation still reads its own definition.
    expect(defOf(a)).toBe('tuple<number, number>');
    expect(defOf(b)).toBe('string');
  });

  test('a genuinely unknown type name still reads as unannotated', () => {
    // The carried resolution must not paper over a name that never resolved.
    const ce = new ComputeEngine();
    const f = ce.box(['Function', 1, ['Typed', 'p', "'nosuchtype'"]]);
    expect(functionLiteralParameters(f)[0].type).toBeUndefined();
  });

  test('a call of a literal whose parameter type is unknown is an error (CE-2710)', () => {
    // The name can still resolve where the literal is applied: the check is
    // made by the call.
    const ce = new ComputeEngine();
    const error = [
      'Error',
      ['ErrorCode', "'invalid-type-annotation'", "'Unknown type `nosuchtype`'"],
      `'"nosuchtype"'`,
    ];
    const call = (type: string) =>
      ce.box(['Apply', ['Function', 'p', ['Typed', 'p', type]], 1]).evaluate()
        .json;
    expect(call("'nosuchtype'")).toEqual(error);
    // A type-name symbol operand takes the same route.
    expect(call('nosuchtype')).toEqual(error);
    // A parameter with a default value too.
    expect(
      ce
        .box([
          'Apply',
          ['Function', 'p', ['Optional', ['Typed', 'p', "'nosuchtype'"], 2]],
        ])
        .evaluate().json
    ).toEqual(error);
    // A name declared before the call resolves there.
    ce.declareType('nosuchtype', 'integer', { alias: true });
    expect(call("'nosuchtype'")).toEqual(1);
  });

  test('a call of a literal whose return type is unknown is an error (CE-2898)', () => {
    const ce = new ComputeEngine();
    const error = [
      'Error',
      ['ErrorCode', "'invalid-type-annotation'", "'Unknown type `nosuchtype`'"],
      `'"nosuchtype"'`,
    ];
    const call = () =>
      ce
        .box(['Apply', ['Function', ['Typed', 'p', "'nosuchtype'"], 'p'], 1])
        .evaluate().json;
    expect(call()).toEqual(error);
    // A literal with no parameter.
    expect(
      ce.box(['Apply', ['Function', ['Typed', 1, "'nosuchtype'"]]]).evaluate()
        .json
    ).toEqual(error);
    // A name declared before the call resolves there.
    ce.declareType('nosuchtype', 'integer', { alias: true });
    expect(call()).toEqual(1);
  });
});
