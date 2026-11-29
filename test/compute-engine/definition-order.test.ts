import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { DefinitionRestorePoint } from '../../src/compute-engine/boxed-expression/definition-restore-point';
import { takeProvisionalDependents } from '../../src/compute-engine/boxed-expression/provisional-application';

// Definition order must not change semantics (Tycho 0.100.0 adoption item 1).
//
// `2a(t)` is genuinely ambiguous: a product when `a` is a scalar, an
// application when `a` is a function. `canonicalInvisibleOperator` decides on
// the only evidence available — whether `a` currently has an operator
// definition — which is right for a fresh parse but froze the WRONG reading
// into a `Function` literal defined BEFORE its callee:
//
//   g(t) := 2a(t)          // `a` unknown → body frozen as 2·a·t
//   a(t) := [cos t, sin t] // too late
//   g(1)                   // → `2a` instead of [2cos 1, 2sin 1]
//
// The repair (`boxed-expression/provisional-application.ts`) records the raw
// operands of any literal whose body made such a provisional reading and
// re-derives the literal when the symbol gains an operator definition.

/** Interpreted and compiled results of `probe` after registering `defs` in
 * order, on a fresh engine. */
function evaluateInOrder(
  defs: string[],
  probe: string
): { interpreted: string; compiled: unknown } {
  return evaluateAfter((ce) => {
    for (const def of defs) ce.parse(def).evaluate();
  }, probe);
}

/** The same, for definitions registered through the programmatic API. */
function evaluateAfter(
  define: (ce: ComputeEngine) => void,
  probe: string
): { interpreted: string; compiled: unknown } {
  const ce = new ComputeEngine();
  define(ce);
  const expr = ce.parse(probe);
  // The compiler declines some of these programs: `run` is then the
  // interpreter fallback.
  const result = compile(expr);
  return { interpreted: expr.evaluate().toString(), compiled: result.run({}) };
}

describe('definition order does not change semantics', () => {
  //
  // 1/ The two-definition witness, list-valued and scalar-valued callee
  //
  describe.each([
    ['list-valued callee', 'a(t)\\coloneq[t, 2t]', 'g(1)'],
    ['scalar-valued callee', 'a(t)\\coloneq t^2+1', 'g(3)'],
  ])('%s', (_label, calleeDef, probe) => {
    const callerDef = 'g(t)\\coloneq 2a(t)';

    test('caller before callee matches callee before caller', () => {
      const calleeFirst = evaluateInOrder([calleeDef, callerDef], probe);
      const callerFirst = evaluateInOrder([callerDef, calleeDef], probe);
      expect(callerFirst.interpreted).toEqual(calleeFirst.interpreted);
      expect(callerFirst.compiled).toEqual(calleeFirst.compiled);
    });
  });

  test('list-valued callee: the frozen product used to survive as `2a`', () => {
    const { interpreted, compiled } = evaluateInOrder(
      ['g(t)\\coloneq 2a(t)', 'a(t)\\coloneq[t, 2t]'],
      'g(1)'
    );
    expect(interpreted).toEqual('[2,4]');
    // `JSON.stringify(NaN)` is `null`: the corrupted body compiled to a free
    // variable `a` and returned NaN behind `success: true`.
    expect(compiled).toEqual([2, 4]);
  });

  test('scalar-valued callee: the frozen product used to survive as `2a`', () => {
    const { interpreted, compiled } = evaluateInOrder(
      ['g(t)\\coloneq 2a(t)', 'a(t)\\coloneq t^2+1'],
      'g(3)'
    );
    expect(interpreted).toEqual('20');
    expect(compiled).toEqual(20);
  });

  test('a sum of two applications is repaired too (the product folds away)', () => {
    // `a(t) + a(2t)` collapsed to `3at` at canonicalization, so there was no
    // product node left to rewrite — the repair re-derives from the RAW body.
    const calleeFirst = evaluateInOrder(
      ['a(t)\\coloneq[t, 2t]', 'g(t)\\coloneq a(t)+a(2t)'],
      'g(1)'
    );
    const callerFirst = evaluateInOrder(
      ['g(t)\\coloneq a(t)+a(2t)', 'a(t)\\coloneq[t, 2t]'],
      'g(1)'
    );
    expect(calleeFirst.interpreted).toEqual('[3,6]');
    expect(callerFirst.interpreted).toEqual(calleeFirst.interpreted);
    expect(callerFirst.compiled).toEqual(calleeFirst.compiled);
  });

  test('a forward reference through a chain of definitions is repaired', () => {
    const calleeFirst = evaluateInOrder(
      ['a(t)\\coloneq t^2', 'g(t)\\coloneq 2a(t)', 'h(t)\\coloneq g(t)+1'],
      'h(3)'
    );
    const callerFirst = evaluateInOrder(
      ['h(t)\\coloneq g(t)+1', 'g(t)\\coloneq 2a(t)', 'a(t)\\coloneq t^2'],
      'h(3)'
    );
    expect(calleeFirst.interpreted).toEqual('19');
    expect(callerFirst.interpreted).toEqual(calleeFirst.interpreted);
    expect(callerFirst.compiled).toEqual(calleeFirst.compiled);
  });

  //
  // 2/ The three-definition Sum-shaped matrix (Tycho's item-121 forward
  //    reference arm): `A` calls both a LIST-valued `a` and a SCALAR-valued
  //    `h`, so every permutation exercises a forward reference of one or both.
  //    A `Sum` body matters: the corrupted emission took the unrolled scalar
  //    arm and returned `[null, null]` (NaN through `JSON`) from
  //    `_SYS.bcastFn` behind `success: true`.
  //
  describe('three-definition Sum matrix', () => {
    const DEFS: Record<string, string> = {
      a: 'a(t)\\coloneq[\\cos t,\\sin t]',
      h: 'h(i)\\coloneq\\operatorname{mod}(10^4\\sin(10^4i),1)',
      A: 'A(t)\\coloneq\\sum_{i=0}^{6}h(i)\\frac{1}{1.4^i}a(2^it+2\\pi h(i+.5))',
    };
    const PROBE = 'A(0.3)';

    // The control: every callee is defined before its caller.
    const reference = evaluateInOrder([DEFS.a, DEFS.h, DEFS.A], PROBE);

    test('the control order produces a 2-vector', () => {
      expect(Array.isArray(reference.compiled)).toBe(true);
      expect(reference.compiled).toHaveLength(2);
      for (const x of reference.compiled as number[])
        expect(Number.isFinite(x)).toBe(true);
    });

    test.each([['h,a,A'], ['a,A,h'], ['h,A,a'], ['A,h,a'], ['A,a,h']])(
      'order %s matches the control order',
      (order) => {
        const { interpreted, compiled } = evaluateInOrder(
          order.split(',').map((k) => DEFS[k]),
          PROBE
        );
        expect(interpreted).toEqual(reference.interpreted);
        expect(compiled).toEqual(reference.compiled);
      }
    );
  });

  //
  // 3/ Route parity: the literal reaches the definition by three routes.
  //
  describe('every literal route is repaired', () => {
    test('the `\\mapsto` route', () => {
      const ce = new ComputeEngine();
      ce.assign('g', ce.parse('t \\mapsto 2a(t)'));
      ce.assign('a', ce.parse('t \\mapsto t^2'));
      expect(ce.parse('g(3)').evaluate().toString()).toEqual('18');
    });

    test('the `ce.box` route', () => {
      const ce = new ComputeEngine();
      ce.assign(
        'g',
        ce.box([
          'Function',
          ['InvisibleOperator', 2, 'a', ['Delimiter', 't']],
          't',
        ])
      );
      ce.assign('a', ce.parse('t \\mapsto t^2'));
      expect(ce.parse('g(3)').evaluate().toString()).toEqual('18');
    });

    test('a nested literal inside the body', () => {
      const ce = new ComputeEngine();
      ce.parse(
        'g(t)\\coloneq\\operatorname{Map}(u \\mapsto a(u)+t, [1,2,3])'
      ).evaluate();
      ce.parse('a(t)\\coloneq t^2').evaluate();
      expect(ce.parse('g(0)').evaluate().toString()).toEqual('[1,4,9]');
    });

    test('a declaration with no value is enough to re-derive the body', () => {
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2a(t)').evaluate();
      ce.declare('a', { signature: '(number) -> number' });
      const def: any = ce.lookupDefinition('g');
      expect(def.operator._lambdaLiteral.toString()).toEqual('(t) => 2a(t)');
      ce.assign('a', ce.parse('t \\mapsto t+1'));
      expect(ce.parse('g(3)').evaluate().toString()).toEqual('8');
    });

    test('the repaired signature is re-inferred, not left scalar', () => {
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2a(t)').evaluate();
      ce.parse('a(t)\\coloneq[\\cos t,\\sin t]').evaluate();
      const def: any = ce.lookupDefinition('g');
      // `t` has no type: the call `a(t)` is typed `any`.
      expect(def.operator.signature.toString()).toEqual(
        '(t: unknown) -> any'
      );
    });

    test('a definition in a local scope is repaired in that scope', () => {
      const ce = new ComputeEngine();
      const result = ce
        .parse('g(t)\\coloneq 2a(t); a(t)\\coloneq t^2; g(3)')
        .evaluate();
      expect(result.toString()).toEqual('18');
    });
  });

  //
  // 4/ Recursion: the repair must not re-enter the definition it is rebuilding.
  //
  describe('recursive definitions', () => {
    test('a self-recursive body still evaluates', () => {
      const ce = new ComputeEngine();
      ce.parse(
        'f(n)\\coloneq\\operatorname{If}(n\\le1, 1, nf(n-1))'
      ).evaluate();
      expect(ce.parse('f(5)').evaluate().toString()).toEqual('120');
    });

    test('mutually recursive definitions still evaluate', () => {
      const ce = new ComputeEngine();
      ce.parse('p(n)\\coloneq\\operatorname{If}(n\\le0, 1, q(n-1))').evaluate();
      ce.parse('q(n)\\coloneq\\operatorname{If}(n\\le0, 0, p(n-1))').evaluate();
      expect(ce.parse('p(5)').evaluate().toString()).toEqual('0');
    });
  });

  //
  // 5/ Juxtaposition on a head with no type information is an application;
  //    it becomes a multiplication when the head is, or becomes, a value.
  //
  describe('juxtaposition multiplication is preserved', () => {
    test('a forever-undefined head stays an application', () => {
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2x(t+1)').evaluate();
      expect(ce.parse('g(3)').evaluate().toString()).toEqual('2x(4)');
    });

    test('a symbol declared numeric after the definition becomes a product', () => {
      // The reverse repair: the body applied `x` while it had no definition,
      // and is re-derived when `x` is declared a value.
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2x(t+1)').evaluate();
      ce.declare('x', 'number');
      expect(ce.parse('g(3)').evaluate().toString()).toEqual('8x');
    });

    test('a symbol declared numeric stays a product', () => {
      const ce = new ComputeEngine();
      ce.declare('x', 'number');
      ce.parse('g(t)\\coloneq 2x(t+1)').evaluate();
      const def: any = ce.lookupDefinition('g');
      expect(def.operator._lambdaLiteral.toString()).toEqual(
        '(t) => 2x * (t + 1)'
      );
    });

    test('a symbol later assigned a number stays a product', () => {
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2x(t+1)').evaluate();
      ce.parse('x\\coloneq5').evaluate();
      expect(ce.parse('g(3)').evaluate().toString()).toEqual('40');
    });

    test('a plain expression applies the head, and the application binds by name', () => {
      // A standalone expression is not repaired, but it does not need to be:
      // the application `x(3)` looks `x` up by name at evaluation, so it sees
      // the definition made after it was parsed.
      const ce = new ComputeEngine();
      const frozen = ce.parse('2x(3)');
      expect(frozen.evaluate().toString()).toEqual('2x(3)');
      ce.parse('x(t)\\coloneq t+1').evaluate();
      expect(frozen.evaluate().toString()).toEqual('8');
      expect(ce.parse('2x(3)').evaluate().toString()).toEqual('8');
    });
  });

  //
  // 6/ Value-definition routes. A function-typed VALUE definition is read as
  //    an application by `canonicalInvisibleOperator` too, so `declare` +
  //    `assign` — which stores the literal as a value under the declared
  //    signature, never as an operator — is exactly as order-dependent.
  //
  describe('the declare-then-assign (value definition) route', () => {
    const declareAssignCaller = (ce: ComputeEngine) => {
      ce.declare('g', '(number) -> number');
      ce.assign('g', ce.parse('t \\mapsto 2a(t)'));
    };

    test('the caller is repaired when it was declared and assigned', () => {
      const calleeFirst = evaluateAfter((ce) => {
        ce.parse('a(t)\\coloneq t^2').evaluate();
        declareAssignCaller(ce);
      }, 'g(3)');
      const callerFirst = evaluateAfter((ce) => {
        declareAssignCaller(ce);
        ce.parse('a(t)\\coloneq t^2').evaluate();
      }, 'g(3)');
      expect(calleeFirst.interpreted).toEqual('18');
      expect(callerFirst.interpreted).toEqual(calleeFirst.interpreted);
      expect(callerFirst.compiled).toEqual(calleeFirst.compiled);
    });

    test('the callee triggers the repair when it arrives by that route', () => {
      const declareAssignCallee = (ce: ComputeEngine) => {
        ce.declare('a', '(number) -> list<number>');
        ce.assign('a', ce.parse('t \\mapsto [t, 2t]'));
      };
      const calleeFirst = evaluateAfter((ce) => {
        declareAssignCallee(ce);
        ce.parse('g(t)\\coloneq 2a(t)').evaluate();
      }, 'g(1)');
      const callerFirst = evaluateAfter((ce) => {
        ce.parse('g(t)\\coloneq 2a(t)').evaluate();
        declareAssignCallee(ce);
      }, 'g(1)');
      expect(calleeFirst.interpreted).toEqual('[2,4]');
      expect(callerFirst.interpreted).toEqual(calleeFirst.interpreted);
      expect(callerFirst.compiled).toEqual(calleeFirst.compiled);
    });

    test('the caller is repaired when it was declared WITH its value', () => {
      // `declare(name, { type, value })` installs the literal through
      // `updateDef` alone — no value-setter write follows it.
      const declareWithValue = (ce: ComputeEngine) =>
        ce.declare('g', {
          type: '(number) -> number',
          value: ce.parse('t \\mapsto 2a(t)'),
        });
      const calleeFirst = evaluateAfter((ce) => {
        ce.parse('a(t)\\coloneq t^2').evaluate();
        declareWithValue(ce);
      }, 'g(3)');
      const callerFirst = evaluateAfter((ce) => {
        declareWithValue(ce);
        ce.parse('a(t)\\coloneq t^2').evaluate();
      }, 'g(3)');
      expect(calleeFirst.interpreted).toEqual('18');
      expect(callerFirst.interpreted).toEqual(calleeFirst.interpreted);
      expect(callerFirst.compiled).toEqual(calleeFirst.compiled);
    });

    test('both halves by that route, in either order', () => {
      const declareAssignCallee = (ce: ComputeEngine) => {
        ce.declare('a', '(number) -> number');
        ce.assign('a', ce.parse('t \\mapsto t^2'));
      };
      const calleeFirst = evaluateAfter((ce) => {
        declareAssignCallee(ce);
        declareAssignCaller(ce);
      }, 'g(3)');
      const callerFirst = evaluateAfter((ce) => {
        declareAssignCaller(ce);
        declareAssignCallee(ce);
      }, 'g(3)');
      expect(calleeFirst.interpreted).toEqual('18');
      expect(callerFirst.interpreted).toEqual(calleeFirst.interpreted);
      expect(callerFirst.compiled).toEqual(calleeFirst.compiled);
    });
  });

  //
  // 7/ A rebuild that cannot be installed. The re-derived body is installed
  //    even when it is INVALID — fresh-parse parity is the contract, and a
  //    silent stale product answers a different question. When the install is
  //    rejected outright, the failure must not take the queue with it.
  //
  describe('a rebuild that fails', () => {
    // The callee's arity leaves the re-derived application a missing argument,
    // which the definition constructor rejects.
    const declareArity2 = (ce: ComputeEngine) =>
      ce.declare('a', { signature: '(number, number) -> number' });

    test('an incompatible arity is rejected in either order', () => {
      // `a(t)` applies the two-parameter `a` to one argument, which gives a
      // function (a partial application, typed `(unknown) -> number`). So the
      // body `2a(t)` is a product with a function factor: the signature check
      // of `Multiply` makes the factor an `incompatible-type` error, as it
      // does for `2\times a(t)`. Either order gives that error as a value.
      // When the callee comes first, the assignment of `g` evaluates to the
      // error. When the caller comes first, the rebuild of the body of `g` is
      // rejected, and the assignment of `a` evaluates to the error. The host
      // route `ce.declare` throws it (see the next test).
      const calleeFirst = new ComputeEngine();
      calleeFirst.parse('a(x,y)\\coloneq x+y').evaluate();
      const assigned = calleeFirst.parse('g(t)\\coloneq 2a(t)').evaluate();
      expect(assigned.isValid).toBe(false);
      expect(JSON.stringify(assigned.json)).toContain('incompatible-type');

      const callerFirst = new ComputeEngine();
      callerFirst.parse('g(t)\\coloneq 2a(t)').evaluate();
      const repaired = callerFirst.parse('a(x,y)\\coloneq x+y').evaluate();
      expect(repaired.operator).toBe('Error');
      expect(JSON.stringify(repaired.json)).toContain('incompatible-type');
    });

    test('the error surfaces and no dependent is dropped', () => {
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2a(t)').evaluate();
      ce.parse('h(t)\\coloneq 2a(t)+1').evaluate();

      const generation = ce._anyVersion;
      expect(() => declareArity2(ce)).toThrow();

      // The callee's own installation is committed — it is valid; only the
      // dependents' rebuilds failed — and so is the generation bump the
      // caller's post-`updateDef` bookkeeping would have been skipped by.
      expect((ce.lookupDefinition('a') as any).operator).toBeDefined();
      expect(ce._anyVersion).toBeGreaterThan(generation);

      // Each dependent kept its previous literal (the application of the
      // placeholder `a`), for a later retry. But it gives no value from that
      // literal: its rebuilt body is invalid, so an application stays
      // unevaluated, as `g(3)` does when `a` is declared first and the
      // definition of `g` is refused. Before, the previous literal applied
      // the two-parameter `a` to one argument and gave `Error("missing")`...
      const literal = (name: string) =>
        (ce.lookupDefinition(name) as any).operator._lambdaLiteral.toString();
      expect(literal('g')).toEqual('(t) => 2a(t)');
      expect(literal('h')).toEqual('(t) => 2a(t) + 1');
      expect(ce.parse('g(3)').evaluate().toString()).toEqual('g(3)');
      const calleeFirst = new ComputeEngine();
      declareArity2(calleeFirst);
      calleeFirst.parse('g(t)\\coloneq 2a(t)').evaluate();
      expect(calleeFirst.parse('g(3)').evaluate().toString()).toEqual('g(3)');
      // ...and BOTH are still waiting, so a later redefinition can retry them.
      // The first failure used to abort the loop over a queue that had already
      // been drained, losing every dependent after it.
      expect(takeProvisionalDependents(ce, 'a')).toHaveLength(2);
    });
  });

  //
  // 8/ A superseded definition must leave the registry with the record: a
  //    symbol can still cache it, and a later repair of the name must
  //    re-derive the installed definition only.
  //
  describe('superseded definitions leave the registry', () => {
    test('only the installed definition waits on the callee', () => {
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2a(t)').evaluate();
      ce.parse('g(t)\\coloneq 3a(t)').evaluate();
      ce.parse('g(t)\\coloneq 4a(t)').evaluate();
      // Each reassignment builds a FRESH operator definition; the two it
      // superseded used to stay in the registry forever, one orphan — with its
      // literal and raw operands — per reassignment.
      expect(takeProvisionalDependents(ce, 'a')).toHaveLength(1);
    });

    test('the last definition is the one repaired', () => {
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2a(t)').evaluate();
      ce.parse('g(t)\\coloneq 3a(t)').evaluate();
      ce.parse('a(t)\\coloneq t^2').evaluate();
      expect(ce.parse('g(3)').evaluate().toString()).toEqual('27');
    });
  });

  //
  // 9/ A rebuilt literal keeps its locals. A `Declare` in a function body
  //    makes a local of the block, and a rebuild after a global of the same
  //    name is made keeps it a local.
  //
  describe('a rebuilt literal keeps its locals', () => {
    const fn = (body: unknown, ...params: string[]): unknown => [
      'Function',
      body,
      ...params,
    ];
    /** `h = n ↦ { let g = z ↦ 0; z ↦ g(z) + n }` */
    const H = [
      'Assign',
      'h',
      fn(
        [
          'Block',
          ['Declare', 'g', "'unknown'", fn(0, 'z')],
          fn(['Add', ['g', 'z'], 'n'], 'z'),
        ],
        'n'
      ),
    ];
    /** The value of each statement, in order, on a fresh engine. */
    const values = (...statements: unknown[]): unknown[] => {
      const ce = new ComputeEngine();
      return statements.map((s) => ce.box(s as never).evaluate().json);
    };

    test('a global function of the same name is not an outer write', () => {
      const [, assign, global, call] = values(
        H,
        ['Assign', 'g', fn(9, 't')],
        ['g', 0],
        ['Apply', ['h', 1], 0]
      );
      expect(assign).toEqual(['Function', ['Block', 9], 't']);
      expect(global).toBe(9);
      expect(call).toBe(1);
    });

    test('a global value of the same name is not an outer write', () => {
      const [, assign, call, global] = values(
        H,
        ['Assign', 'g', 5],
        ['Apply', ['h', 1], 0],
        'g'
      );
      expect(assign).toBe(5);
      expect(call).toBe(1);
      expect(global).toBe(5);
    });

    test('a closure stored before the global keeps its local', () => {
      const results = values(
        H,
        ['Assign', 'q', ['h', 1]],
        ['Assign', 'g', fn(9, 't')],
        ['q', 0]
      );
      expect(results[3]).toBe(1);
    });

    test('a rebuild for another name keeps the local', () => {
      // `other` starts the rebuild. By then the global `g` exists, and the
      // rebuild still reads the declaration of `g` as a local.
      const results = values(
        [
          'Assign',
          'h',
          fn(
            [
              'Block',
              ['Declare', 'g', "'unknown'", fn(0, 'z')],
              ['Add', ['g', 'n'], ['other', 'n']],
            ],
            'n'
          ),
        ],
        ['Assign', 'g', fn(9, 't')],
        ['Assign', 'other', fn(['Multiply', 2, 'u'], 'u')],
        ['h', 1],
        ['g', 0]
      );
      expect(results[2]).toEqual([
        'Function',
        ['Block', ['Multiply', 2, 'u']],
        'u',
      ]);
      expect(results[3]).toBe(2);
      expect(results[4]).toBe(9);
    });

    test('a local of a nested literal stays a local', () => {
      const results = values(
        [
          'Assign',
          'h',
          fn(
            [
              'Block',
              [
                'Declare',
                'k',
                "'unknown'",
                fn(
                  [
                    'Block',
                    ['Declare', 'g', "'unknown'", fn('m', 'z')],
                    ['g', 'm'],
                  ],
                  'm'
                ),
              ],
              ['k', 'n'],
            ],
            'n'
          ),
        ],
        ['Assign', 'g', fn(9, 't')],
        ['h', 3],
        ['g', 0]
      );
      expect(results[2]).toBe(3);
      expect(results[3]).toBe(9);
    });

    test('a nested block still writes the local of the outer block', () => {
      // `a` is a local of the outer block, so `a := 2` in the nested block
      // writes that local on the first canonicalization, and also in the
      // rebuild that `other` starts: `a + other(5)` is `2 + 10`. Only a
      // binding outside the literal is ignored.
      const results = values(
        [
          'Assign',
          'h',
          fn(
            [
              'Block',
              ['Declare', 'a', "'unknown'", 1],
              ['Block', ['Assign', 'a', 2]],
              ['Add', 'a', ['other', 'n']],
            ],
            'n'
          ),
        ],
        ['Assign', 'a', 100],
        ['Assign', 'other', fn(['Multiply', 2, 'u'], 'u')],
        ['h', 5],
        'a'
      );
      expect(results[3]).toBe(12);
      expect(results[4]).toBe(100);
    });

    test('a global that exists when the function is written is an outer write', () => {
      const [, assign] = values(['Assign', 'g', fn(9, 't')], [
        'Assign',
        'h',
        fn(
          [
            'Block',
            ['Assign', 'g', fn(0, 'z')],
            fn(['Add', ['g', 'z'], 'n'], 'z'),
          ],
          'n'
        ),
      ]);
      expect(JSON.stringify(assign)).toContain(
        'writes outside a function require a declared `scope` effect'
      );
    });
  });
});

test.each(['Assign', 'host', 'enclosing restore point'] as const)(
  'a rejected dependent effects change is atomic through %s',
  (route) => {
    const ce = new ComputeEngine();
    const twice = ['Multiply', 2, 'x'] as const;
    ce.box(['Assign', 'h', ['Function', twice, 'x']]).evaluate();
    ce.declare('flexible', {
      signature: '(number) any -> number',
      evaluate: ce.box(['Function', ['h', 'x'], 'x']),
    });
    ce.declare('g', {
      signature: '(number) pure -> number',
      evaluate: ce.box(['Function', ['h', 'x'], 'x']),
    });
    const oldHelper = ce.lookupDefinition('h');
    const oldCall = ce.box(['g', 3]);
    expect(oldCall.evaluate().json).toBe(6);
    const random = ['Function', ['Add', 'x', ['Random']], 'x'] as const;

    const refuse = () => {
      if (route === 'host') {
        expect(() => ce.assign('h', ce.box(random))).toThrow();
      } else {
        const result = ce.box(['Assign', 'h', random]).evaluate();
        expect(result.operator).toBe('Error');
        expect(JSON.stringify(result.json)).toContain('random effects');
      }
      expect(ce.lookupDefinition('h')).toBe(oldHelper);
      expect(oldCall.evaluate().json).toBe(6);
      expect(ce.box(['flexible', 3]).evaluate().json).toBe(6);
      expect(ce.box(['g', 3]).evaluate().json).toBe(6);
      expect(ce.box(['h', 3]).evaluate().json).toBe(6);
    };

    const checkpoint =
      route === 'enclosing restore point' ? new DefinitionRestorePoint(ce) : undefined;
    checkpoint?.open();
    try {
      refuse();
      refuse();
      ce.assign('h', ce.box(['Function', ['Multiply', 4, 'x'], 'x']));
      expect(oldCall.evaluate().json).toBe(12);
      expect(ce.box(['flexible', 3]).evaluate().json).toBe(12);
    } finally {
      checkpoint?.restore();
    }
    if (checkpoint !== undefined) {
      // A real caller advances the cache generations after restoring.
      ce._noteStateEvent({ kind: 'binding-repair' });
      expect(oldCall.evaluate().json).toBe(6);
      expect(ce.box(['flexible', 3]).evaluate().json).toBe(6);
    }
  }
);

// A function that states its effects is checked against the literal that a
// helper it calls holds. A new literal of the helper that falsifies the
// contract is refused, as for a helper that is an operator (CE-1629).
describe('an assignment that falsifies a stated effect contract', () => {
  const twice = ['Function', ['Multiply', 2, 'x'], 'x'] as const;
  const random = ['Function', ['Add', 'x', ['Random']], 'x'] as const;

  const helpers = {
    'a declared value': (ce: ComputeEngine) => {
      ce.declare('h', '(number) -> number');
      ce.box(['Assign', 'h', twice]).evaluate();
    },
    'a value declared with its literal': (ce: ComputeEngine) =>
      ce.declare('h', { type: '(number) -> number', value: ce.box(twice) }),
    'an operator with a declared signature': (ce: ComputeEngine) =>
      ce.declare('h', {
        signature: '(number) -> number',
        evaluate: ce.box(twice),
      }),
  };
  const callers = {
    'an operator': (ce: ComputeEngine, body: unknown) =>
      ce.declare('g', {
        signature: '(number) pure -> number',
        evaluate: ce.box(['Function', body as any, 'x']),
      }),
    'a value': (ce: ComputeEngine, body: unknown) =>
      ce.declare('g', {
        type: '(number) pure -> number',
        value: ce.box(['Function', body as any, 'x']),
      }),
    'a declared value then assigned': (ce: ComputeEngine, body: unknown) => {
      ce.declare('g', '(number) pure -> number');
      ce.assign('g', ce.box(['Function', body as any, 'x']));
    },
  };

  for (const [helper, makeHelper] of Object.entries(helpers))
    for (const [caller, makeCaller] of Object.entries(callers))
      test(`helper: ${helper}, caller: ${caller}`, () => {
        const ce = new ComputeEngine();
        makeHelper(ce);
        makeCaller(ce, ['h', 'x']);
        expect(ce.box(['g', 3]).evaluate().json).toBe(6);

        const result = ce.box(['Assign', 'h', random]).evaluate();
        expect(result.operator).toBe('Error');
        expect(JSON.stringify(result.json)).toContain('random effects');
        expect(() => ce.assign('h', ce.box(random))).toThrow(
          /declared effects `pure`/
        );
        expect(ce.box(['g', 3]).evaluate().json).toBe(6);
        expect(ce.box(['h', 3]).evaluate().json).toBe(6);
        expect(ce.lookupDefinition('g')!.operator?.pure ?? true).toBe(true);

        // A pure literal is accepted.
        ce.assign('h', ce.box(['Function', ['Multiply', 4, 'x'], 'x']));
        expect(ce.box(['g', 3]).evaluate().json).toBe(12);
      });

  test('through a helper that calls the helper', () => {
    const ce = new ComputeEngine();
    helpers['a declared value'](ce);
    ce.declare('k', '(number) -> number');
    ce.assign('k', ce.box(['Function', ['h', 'x'], 'x']));
    callers['an operator'](ce, ['k', 'x']);
    const result = ce.box(['Assign', 'h', random]).evaluate();
    expect(result.operator).toBe('Error');
    expect(ce.box(['g', 3]).evaluate().json).toBe(6);
  });

  // `k` states no effects: they are inferred from the literal of `h` that
  // the binding holds now, not when `k` was defined (CE-1674).
  test('through an operator with inferred effects', () => {
    const ce = new ComputeEngine();
    helpers['a declared value'](ce);
    ce.box(['Assign', 'k', ['Function', ['h', 'x'], 'x']]).evaluate();
    callers['an operator'](ce, ['k', 'x']);
    const result = ce.box(['Assign', 'h', random]).evaluate();
    expect(result.operator).toBe('Error');
    expect(JSON.stringify(result.json)).toContain('random effects');
    expect(ce.box(['g', 3]).evaluate().json).toBe(6);
    expect(ce.lookupDefinition('k')!.operator?.pure).toBe(true);
  });

  test('an operator with inferred effects follows a new literal of its helper', () => {
    const ce = new ComputeEngine();
    helpers['a declared value'](ce);
    ce.box(['Assign', 'k', ['Function', ['h', 'x'], 'x']]).evaluate();
    const k = () => ce.lookupDefinition('k')!.operator!;
    expect(k().pure).toBe(true);
    ce.box(['Assign', 'h', random]).evaluate();
    expect(k().pure).toBe(false);
    expect(k().drawsRandom).toBe(true);
    ce.box(['Assign', 'h', twice]).evaluate();
    expect(k().pure).toBe(true);
    expect(ce.box(['k', 3]).evaluate().json).toBe(6);
  });

  test('an operator with inferred effects follows the first literal of its helper', () => {
    const ce = new ComputeEngine();
    ce.declare('h', '(number) -> number');
    ce.box(['Assign', 'k', ['Function', ['h', 'x'], 'x']]).evaluate();
    const k = () => ce.lookupDefinition('k')!.operator!;
    expect(k().pure).toBe(true);
    ce.box(['Assign', 'h', random]).evaluate();
    expect(k().pure).toBe(false);
  });

  test('the arrow of a value with an inferred type follows a new literal of its helper', () => {
    const ce = new ComputeEngine();
    helpers['a declared value'](ce);
    ce.declare('g', { value: ce.box(['Function', ['h', 'x'], 'x']) });
    expect(ce.box('g').type.toString()).not.toContain('random');
    ce.box(['Assign', 'h', random]).evaluate();
    expect(ce.box('g').type.toString()).toContain('random');
  });

  test('a contract that admits the effect accepts the literal', () => {
    const ce = new ComputeEngine();
    helpers['a declared value'](ce);
    ce.declare('g', {
      signature: '(number) random -> number',
      evaluate: ce.box(['Function', ['h', 'x'], 'x']),
    });
    const result = ce.box(['Assign', 'h', random]).evaluate();
    expect(result.operator).toBe('Function');
    expect(ce.box(['h', 3]).evaluate().operator).not.toBe('Error');
  });

  test('a contract that was false before does not refuse the assignment', () => {
    const ce = new ComputeEngine();
    helpers['a declared value'](ce);
    callers['an operator'](ce, ['h', 'x']);
    // A write that does not check the contract.
    ce._setSymbolValue('h', ce.box(random));
    const result = ce.box(['Assign', 'h', twice]).evaluate();
    expect(result.operator).toBe('Function');
    ce.declare('m', '(number) -> number');
    expect(ce.box(['Assign', 'm', random]).evaluate().operator).toBe(
      'Function'
    );
  });
});
