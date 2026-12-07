import { ComputeEngine } from '../../../src/compute-engine';

import { engine } from '../../utils';

const ce: ComputeEngine = engine;

describe('DECLARING', () => {
  beforeAll(() => {
    ce.pushScope();
  });
  afterAll(() => {
    ce.popScope();
  });
  test('Declare a variable with a type', () => {
    ce.declare('a', { type: 'number' });
    expect(ce.expr('a').type.toString()).toEqual('number');
  });

  test('Declare a variable with value', () => {
    ce.declare('b', { value: 5 });
    expect(ce.expr('b').type.toString()).toEqual('integer');
    expect(ce.expr('b').valueOf()).toEqual(5);
  });

  test('Declare a variable with value and type', () => {
    ce.declare('c', { type: 'number', value: 5 });
    expect(ce.expr('c').type.toString()).toEqual('number');
    expect(ce.expr('c').valueOf()).toEqual(5);
  });

  test('["Declare"] operator with type and value evaluates to the value', () => {
    // The 3-operand form of the `Declare` operator declares the symbol with
    // the given type, sets its initial value, and evaluates to that value.
    const result = ce.box(['Declare', 'dv1', 'integer', 42]).evaluate();
    expect(result.valueOf()).toEqual(42);
    expect(ce.expr('dv1').type.toString()).toEqual('integer');
    expect(ce.expr('dv1').valueOf()).toEqual(42);
  });

  test('["Declare"] operator without a value is a static error', () => {
    const result = ce.box(['Declare', 'dv2', 'integer']);
    expect(result.json).toEqual([
      'Error',
      ['ErrorCode', "'declaration-without-value'", "'dv2'"],
    ]);
  });

  test("Can't declare twice in same scope", () => {
    ce.declare('d', { type: 'number' });

    expect(() => ce.declare('d', { type: 'boolean' })).toThrow(
      `The symbol \`d\` is already declared`
    );
  });

  test('declare() refines an auto-declared (inferred) binding', () => {
    // A declare-first flow: parsing auto-declares names; an explicit declare
    // must then refine them on the same engine without throwing.
    const ce2 = new ComputeEngine();
    ce2.parse('g(x) := f(x) + 1', { strict: false }); // auto-declares g and f
    expect(() => ce2.declare('g', 'function')).not.toThrow();
    expect(() => ce2.declare('f', 'function')).not.toThrow();
  });

  test('declare() refines an inferred type', () => {
    const ce2 = new ComputeEngine();
    ce2.parse('a + 1'); // a inferred as number
    ce2.declare('a', 'integer');
    expect(ce2.expr('a').type.toString()).toEqual('integer');
  });

  test('re-declaring an explicit binding still throws', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('e', { type: 'number' });
    expect(() => ce2.declare('e', { type: 'boolean' })).toThrow(
      `The symbol \`e\` is already declared`
    );
  });

  // An operator declared without a `signature` has an inferred signature,
  // like a binding declared from a use. It is still an explicit declaration,
  // so a second declaration of the same name must throw, as it does when the
  // first declaration has a `signature`.
  test('re-declaring an operator declared without a signature throws', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('Sq', { evaluate: ([x]) => x.mul(x) });
    expect(() => ce2.declare('Sq', { evaluate: () => ce2.number(-1) })).toThrow(
      `The symbol \`Sq\` is already declared in this scope`
    );
    expect(ce2.box(['Sq', 3]).evaluate().toString()).toBe('9');
  });

  test('re-declaring an operator declared with a signature throws', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('Sq', {
      signature: '(number) -> number',
      evaluate: ([x]) => x.mul(x),
    });
    expect(() =>
      ce2.declare('Sq', {
        signature: '(number) -> number',
        evaluate: () => ce2.number(-1),
      })
    ).toThrow(`The symbol \`Sq\` is already declared in this scope`);
  });

  test('re-declaring an operator with only a canonical handler throws', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('Twice', {
      canonical: ([x], { engine }) => engine.function('Multiply', [2, x]),
    });
    expect(() =>
      ce2.declare('Twice', { evaluate: () => ce2.number(-1) })
    ).toThrow(`The symbol \`Twice\` is already declared in this scope`);
  });

  test('re-declaring an operator with only an sgn handler throws', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('Pos', { sgn: () => 'positive' });
    expect(() =>
      ce2.declare('Pos', { evaluate: () => ce2.number(-1) })
    ).toThrow(`The symbol \`Pos\` is already declared in this scope`);
  });

  test('re-declaring an operator marked with an inferred signature and a lazy flag throws', () => {
    // The `lazy` flag is a statement of the author, so the definition is not
    // a host marker that a second declaration can replace.
    const ce2 = new ComputeEngine();
    ce2.declare('Held', {
      signature: '(unknown) -> unknown',
      inferredSignature: true,
      lazy: true,
    });
    expect(() =>
      ce2.declare('Held', { evaluate: () => ce2.number(-1) })
    ).toThrow(`The symbol \`Held\` is already declared in this scope`);
  });

  test('re-declaring an operator marked with an inferred signature and pure: false throws', () => {
    // `pure: false` sets the effect set but not `effectsDeclared`, so the
    // replace test must also look at the effect set.
    const ce2 = new ComputeEngine();
    ce2.declare('Impure', {
      signature: '(unknown) -> unknown',
      inferredSignature: true,
      pure: false,
    });
    expect(() =>
      ce2.declare('Impure', { evaluate: () => ce2.number(-1) })
    ).toThrow(`The symbol \`Impure\` is already declared in this scope`);
  });

  test('re-declaring an operator with only a complexity throws', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('Heavy', { complexity: 3 });
    expect(() =>
      ce2.declare('Heavy', { evaluate: () => ce2.number(-1) })
    ).toThrow(`The symbol \`Heavy\` is already declared in this scope`);
  });

  test('re-declaring a function assigned from a literal throws', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('sq', ce2.parse('x \\mapsto x^2'));
    expect(() => ce2.declare('sq', { evaluate: () => ce2.number(-1) })).toThrow(
      `The symbol \`sq\` is already declared in this scope`
    );
    expect(ce2.box(['sq', 3]).evaluate().toString()).toBe('9');
  });

  test('declare() still defines an operator declared from a use', () => {
    const ce2 = new ComputeEngine();
    ce2.parse('f(x)');
    ce2.declare('f', { evaluate: ([x]) => x.add(1) });
    expect(ce2.parse('f(2)').evaluate().toString()).toBe('3');
  });

  test('declare() still defines an operator marked with an inferred signature', () => {
    // A host can declare a name as an operator, with no handler, before it
    // gives a definition.
    const ce2 = new ComputeEngine();
    ce2.declare('q', {
      signature: '(unknown) -> unknown',
      inferredSignature: true,
    });
    ce2.declare('q', { evaluate: ([x]) => x.add(1) });
    expect(ce2.box(['q', 2]).evaluate().toString()).toBe('3');
  });

  test('extend mode still changes an operator declared without a signature', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('Sq', { evaluate: ([x]) => x.mul(x) });
    ce2.declare('Sq', { description: 'square' }, { extend: true });
    const def = ce2.lookupDefinition('Sq')!.operator!;
    expect(def.description).toBe('square');
    expect(ce2.box(['Sq', 3]).evaluate().toString()).toBe('9');
  });

  // A `Block` canonicalizes all its statements before it evaluates them, and
  // the canonical pass of `DefineFunction` installs the clause at that time.
  // So when the `Declare` statement of the "declare, then define" form runs,
  // the name already holds the clause of the next statement. The `Declare`
  // statement may replace it, because the definition runs after it and
  // installs the clause again under the declared signature. A declaration
  // that follows a definition that has run is still refused.
  //
  // Expected failure: the program gives the error
  // `declaration-without-value` for `fact`, not 120. Tracked in
  // docs/plans/2026-11-11-bound-once-evidence/step1-state.md.
  test.failing('a Declare statement before a definition in a Block gives the signature', () => {
    const ce2 = new ComputeEngine();
    const fact = [
      'DefineFunction',
      'fact',
      [
        'Function',
        [
          'If',
          ['LessEqual', 'n', 0],
          1,
          ['Multiply', 'n', ['fact', ['Subtract', 'n', 1]]],
        ],
        'n',
      ],
    ];
    const program = ce2.box([
      'Block',
      ['Declare', 'fact', "'(integer) -> integer'"],
      fact,
      ['fact', 5],
    ] as any);
    expect(program.evaluate().toString()).toBe('120');

    const ce3 = new ComputeEngine();
    const late = ce3.box([
      'Block',
      ['DefineFunction', 'h', ['Function', ['Add', 'n', 1], 'n']],
      [
        'Declare',
        'h',
        "'(integer) -> integer'",
        ['Function', ['Add', 'n', 2], 'n'],
      ],
      ['h', 5],
    ] as any);
    expect(() => late.evaluate()).toThrow(
      `The symbol \`h\` is already declared in this scope`
    );
  });

  test('Declare a variable and widen type', () => {
    ce.declare('g', { value: 5 }); // Inferred as integer
    expect(ce.expr('g').type.toString()).toEqual('integer');
    ce.assign('g', 5.5);
    expect(ce.expr('g').type.toString()).toEqual('real');
  });

  // D11 (USER DECISION 2026-07-02): the juxtaposition parser's function-
  // application auto-declaration is a heuristic guess, so it is marked
  // INFERRED. A later scalar use / assign must be able to override it.
  test('D11: strict-mode inferred function symbol widens to a scalar', () => {
    const ce2 = new ComputeEngine();
    expect(ce2.strict).toBe(true);
    // `gcd(12,8)` misparses to `c·g·d(12,8)` — the `d` symbol is applied to
    // (12,8) and read as a function. The declaration that `ce.infer()`
    // commits for it must be inferred (a guess), not a permanent assertion.
    ce2.infer([ce2.parse('gcd(12,8)')]);
    const def: any = ce2.lookupDefinition('d');
    expect(def && 'value' in def ? def.value.inferredType : false).toBe(true);
    // Reassigning a scalar value must not throw and must take over the type…
    expect(() => ce2.assign('d', 5)).not.toThrow();
    // …so `d` now behaves as the number 5.
    expect(ce2.parse('d+1').evaluate().isSame(6)).toBe(true);
  });

  test('D11: an auto-declared function symbol still works as a function', () => {
    // The other direction of widening: a symbol genuinely used as a function
    // (auto-declared inferred) must keep working when a function literal is
    // assigned to it.
    const ce2 = new ComputeEngine();
    ce2.parse('f(x)'); // auto-declares f as an inferred function
    ce2.assign('f', ce2.parse('x \\mapsto x + 1'));
    expect(ce2.parse('f(2)').evaluate().isSame(3)).toBe(true);
  });

  test('D11: lenient-mode gcd(12,8) juxtaposition is unchanged', () => {
    const ce2 = new ComputeEngine();
    ce2.strict = false;
    expect(ce2.parse('gcd(12,8)').json).toEqual([
      'Multiply',
      'c',
      'g',
      ['d', 12, 8],
    ]);
  });

  // test('Default value of declared variables', () => {
  //   ce.declare('d', { value: 42 });
  //   expect(ce.expr('d').value).toEqual(42);
  // });

  test('["Declare"] attributes dict: const via type, value, attrs', () => {
    // ["Declare", sym, type, value, { constant: True }] declares a constant.
    const result = ce
      .box([
        'Declare',
        'c1',
        'real',
        5,
        ['Dictionary', ['KeyValuePair', 'constant', 'True']],
      ])
      .evaluate();
    expect(result.valueOf()).toEqual(5);
    expect(ce.expr('c1').type.toString()).toEqual('real');
    expect(ce.expr('c1').valueOf()).toEqual(5);
    // Assigning to a constant throws.
    expect(() => ce.box(['Assign', 'c1', 6]).evaluate()).toThrow(/constant/);
  });

  test('["Declare"] attributes dict: const with no value (dict in slot 2) is a static error', () => {
    const result = ce.box([
      'Declare',
      'c2',
      ['Dictionary', ['KeyValuePair', 'constant', 'True']],
    ]);
    expect(result.operator).toEqual('Error');
  });

  test('["Declare"] attributes dict: pure dict carrying type + value + constant', () => {
    const result = ce
      .box([
        'Declare',
        'c3',
        [
          'Dictionary',
          ['KeyValuePair', 'type', 'real'],
          ['KeyValuePair', 'value', 5],
          ['KeyValuePair', 'constant', 'True'],
        ],
      ])
      .evaluate();
    expect(result.valueOf()).toEqual(5);
    expect(ce.expr('c3').type.toString()).toEqual('real');
    expect((ce.lookupDefinition('c3') as any).value.isConstant).toBe(true);
  });

  test('["Declare"] attributes dict: holdUntil + constant', () => {
    const result = ce
      .box([
        'Declare',
        'g1',
        'real',
        9.81,
        [
          'Dictionary',
          ['KeyValuePair', 'holdUntil', ['String', 'N']],
          ['KeyValuePair', 'constant', 'True'],
        ],
      ])
      .evaluate();
    expect(result.valueOf()).toEqual(9.81);
    expect((ce.lookupDefinition('g1') as any).value.holdUntil).toEqual('N');
    expect((ce.lookupDefinition('g1') as any).value.isConstant).toBe(true);
  });

  test('["Declare"] attributes dict: non-const dict stays mutable', () => {
    // A dict without `constant` declares an ordinary (mutable) binding.
    const result = ce
      .box([
        'Declare',
        'm1',
        'real',
        1,
        ['Dictionary', ['KeyValuePair', 'holdUntil', ['String', 'N']]],
      ])
      .evaluate();
    expect(result.valueOf()).toEqual(1);
    expect((ce.lookupDefinition('m1') as any).value.isConstant).toBe(false);
    // Assigning succeeds and changes the value.
    expect(() => ce.box(['Assign', 'm1', 2]).evaluate()).not.toThrow();
    expect(ce.expr('m1').N().valueOf()).toEqual(2);
  });

  test('["Declare"] attributes dict: const over an auto-declared binding', () => {
    // Exercises the auto-declare upgrade path: `u1` is first auto-declared as
    // an inferred, value-less binding, then `Declare` upgrades it in place to
    // a constant with a type and value. Reassignment must then be rejected.
    const ce2 = new ComputeEngine();
    ce2.box('u1').add(1); // auto-declares u1 (inferred number, no value)
    const result = ce2
      .box([
        'Declare',
        'u1',
        'real',
        5,
        ['Dictionary', ['KeyValuePair', 'constant', 'True']],
      ])
      .evaluate();
    expect(result.valueOf()).toEqual(5);
    expect(ce2.expr('u1').type.toString()).toEqual('real');
    expect(ce2.expr('u1').valueOf()).toEqual(5);
    expect((ce2.lookupDefinition('u1') as any).value.isConstant).toBe(true);
    expect(() => ce2.box(['Assign', 'u1', 6]).evaluate()).toThrow(/constant/);
  });
});

describe('CONSTANTS', () => {
  beforeAll(() => {
    ce.pushScope();
    ce.declare('c', { type: 'number', value: 5, isConstant: true });
    ce.declare('d', { type: 'number', isConstant: true }); // Constant without value
  });
  afterAll(() => {
    ce.popScope();
  });
  test('Access constant', () => {
    expect(ce.expr('c').valueOf()).toEqual(5);
  });
  test('Access constant without value', () => {
    expect(ce.expr('d').value?.toString()).toBeUndefined();
    expect(ce.expr('d').type.toString()).toEqual('number');
  });
  test("Constants can't be changed", () => {
    expect(() => (ce.expr('c').value = 0)).toThrow(
      `The value of the constant \`c\` cannot be changed`
    );
  });
  test('Access value-less constants', () => {
    // The value of a value-less constant is undefined
    expect(ce.expr('True').value).toBeUndefined();
    expect(ce.expr('q').value).toBeUndefined();
  });
});

describe('VARIABLES IN NESTED SCOPES', () => {
  beforeAll(() => {
    ce.pushScope();
    ce.declare('var1', { type: 'number', value: 5 });
  });
  afterAll(() => {
    ce.popScope();
  });

  test('Access global from inner scope', () => {
    ce.pushScope();
    ce.declare('var1', { type: 'number', value: 10 });
    expect(ce.expr('var1').valueOf()).toEqual(10);
    ce.popScope();
  });

  test('Change local in inner scope', () => {
    ce.pushScope();
    ce.declare('var1', { type: 'number', value: 10 });
    ce.expr('var1').value = 20;
    expect(ce.expr('var1').valueOf()).toEqual(20);
    ce.popScope();
  });
});

// Although the compute engine uses lexical scoping, we can simulate dynamic
// scoping by using the `Symbol` operator.
describe('DYNAMIC SCOPING', () => {
  beforeAll(() => {
    ce.pushScope();
    ce.declare('var1', { type: 'number', value: 5 });
    ce.declare('f', 'function');
    ce.declare('g', 'function');
    // 'f' is lexically scoped, 'g' is dynamically scoped
    ce.assign('f', ce.function('Function', [['Block', 'var1']]));
    ce.assign('g', ce.function('Function', [['Symbol', 'var1']]));
  });
  afterAll(() => {
    ce.popScope();
  });
  test('Lexical scoping', () => {
    expect(
      ce
        .function('Block', [
          ['Declare', 'var1', 'number', 10],
          ['f'],
        ])
        .evaluate()
        .valueOf()
    ).toMatchInlineSnapshot(`5`); // 5 — correct lexical scoping: f sees var1=5 from its defining scope
  });
  test('Dynamic scoping', () => {
    expect(
      ce
        .function('Block', [
          ['Declare', 'var1', 'number', 10],
          ['g'],
        ])
        .evaluate()
        .valueOf()
    ).toMatchInlineSnapshot(`5`); // 5 — g's Block scope is lexically parented to S (var1=5), not the calling block
  });
});

describe('FUNCTIONS WITH ARGUMENTS AND LOCAL VARIABLES', () => {
  beforeAll(() => {
    ce.pushScope();
    ce.declare('f', { type: '(number) -> number' });
    ce.declare('x', { type: 'number', value: 5 });
    ce.assign('f', ce.expr(['Function', ['Multiply', 'x', 2], 'x']));
  });
  afterAll(() => {
    ce.popScope();
  });
  test('Calling function with arguments', () => {
    expect(ce.expr(['f', 15]).evaluate().valueOf()).toEqual(30);
    expect(ce.expr('x').evaluate().valueOf()).toEqual(5);
  });
});

describe('FUNCTIONS WITH RETURN STATEMENT', () => {
  beforeAll(() => ce.pushScope());
  afterAll(() => ce.popScope());

  test('Return at top level of Block is the function result', () => {
    // f(n) = Block(t = n * 2, Return(t))
    // Return at the top level of Block correctly short-circuits.
    const f = ce.expr([
      'Function',
      [
        'Block',
        ['Declare', 'ret_t', 'number', ['Multiply', 'ret_n', 2]],
        ['Return', 'ret_t'],
        // This statement must NOT be reached:
        ['Assign', 'ret_t', 999],
      ],
      'ret_n',
    ]);
    ce.pushScope();
    ce.declare('ret_f', 'function');
    ce.assign('ret_f', f);
    expect(ce.expr(['ret_f', 3]).evaluate().valueOf()).toEqual(6);
    expect(ce.expr(['ret_f', 5]).evaluate().valueOf()).toEqual(10);
    ce.popScope();
  });
});

describe('FUNCTIONS WITH CONFLICTING ARGUMENTS AND LOCAL VARIABLES', () => {
  test('a body local that re-declares the parameter is refused at canonicalization', () => {
    // Ruled 2026-09-05: `Declare(x)` in the body of `(x) => …` re-declares the
    // parameter. It used to be refused only when the function was CALLED (a
    // thrown "already declared in this scope"); the statement is now the
    // `variable-redeclaration` error value in the canonical literal, so the
    // literal is invalid before any call, and a typed assignment of it
    // (`f: (number) -> number`) is refused as well.
    const f = ce.expr([
      'Function',
      ['Block', ['Declare', 'x'], ['Multiply', 'x', 2]],
      'x',
    ]);
    expect(f.op1.ops![0].json).toEqual([
      'Error',
      ['ErrorCode', "'variable-redeclaration'", "'x'"],
    ]);
    expect(f.isValid).toBe(false);
  });
});

describe('RECURSIVE FUNCTION WITH OUTER VARIABLE', () => {
  beforeAll(() => {
    ce.pushScope();
    // `scope` declared: the body writes the outer `counter`, which the
    // default-`!scope` ceiling refuses on a bare declaration
    // (docs/EFFECTS-MODEL.md, "Scope is opt-in").
    ce.declare('fib', { type: '(number) scope -> number' });
    ce.declare('counter', { type: 'number', value: 0 });
    ce.assign(
      'fib',
      ce.expr([
        'Function',
        [
          'Block',
          ['Assign', 'counter', ['Add', 'counter', 1]],
          [
            'If',
            ['Less', 'n', 2],
            'n',
            ['Add', ['fib', ['Add', 'n', -1]], ['fib', ['Add', 'n', -2]]],
          ],
        ],
        'n',
      ])
    );
  });
  afterAll(() => {
    ce.popScope();
  });

  test('Calling recursive function', () => {
    expect(ce.expr(['fib', 8]).evaluate().valueOf()).toEqual(21);
    expect(ce.expr('counter').evaluate().valueOf()).toEqual(67);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// REGRESSION: Lexical scoping — function should see DEFINING scope, not
// calling scope.
// ─────────────────────────────────────────────────────────────────────────
describe('REGRESSION: Lexical scoping', () => {
  beforeAll(() => {
    ce.pushScope();
    ce.declare('lc_reg_c', { value: 5 });
    ce.declare('lc_reg_f', 'function');
    ce.assign('lc_reg_f', ce.expr(['Function', ['Block', 'lc_reg_c']]));
  });
  afterAll(() => ce.popScope());

  test('function returns defining-scope value, not calling-scope value', () => {
    // Inner scope re-declares lc_reg_c = 10 — with true lexical scoping,
    // lc_reg_f() must still return 5 (the defining scope's value, not 10).
    let result: unknown;
    try {
      ce.pushScope();
      ce.declare('lc_reg_c', { value: 10 });
      result = ce.expr(['lc_reg_f']).evaluate().valueOf();
    } finally {
      ce.popScope();
    }
    expect(result).toEqual(5);
  });

  test('recursive function has per-call parameter isolation', () => {
    // f(n) = if n <= 0 then 0 else n + f(n-1)
    // With shared _localScope, recursive calls corrupt each other's params.
    // With fresh scopes, each call has isolated params: f(3) = 3+2+1+0 = 6.
    ce.pushScope();
    try {
      ce.declare('reclc_f', 'function');
      ce.assign(
        'reclc_f',
        ce.expr([
          'Function',
          [
            'Block',
            [
              'If',
              ['LessEqual', 'reclc_n', 0],
              0,
              ['Add', 'reclc_n', ['reclc_f', ['Subtract', 'reclc_n', 1]]],
            ],
          ],
          'reclc_n',
        ])
      );
      expect(ce.expr(['reclc_f', 3]).evaluate().valueOf()).toEqual(6);
    } finally {
      ce.popScope();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// REGRESSION: BigOp scope isolation — Sum's localScope should contain ONLY
// the index variable.
// ─────────────────────────────────────────────────────────────────────────
describe('REGRESSION: BigOp scope isolation', () => {
  beforeAll(() => ce.pushScope());
  afterAll(() => ce.popScope());

  test('Sum localScope.bindings contains only the index variable', () => {
    // Sum(k*x, Limits(k, 0, M)) — only k should be in the BigOp local scope.
    // Before the fix, x and M are also auto-declared there (scope pollution).
    const sum = ce.expr([
      'Sum',
      ['Multiply', 'k', 'x'],
      ['Limits', 'k', 0, 'M'],
    ]);
    const keys = [...(sum.localScope?.bindings.keys() ?? [])];
    expect(keys).toEqual(['k']);
  });

  test('Repeated BigOp evaluation is idempotent (stale index value safety)', () => {
    // Evaluating Sum(j, Limits(j, 1, 4)) twice must give 10 both times.
    // If stale j=4 from the first evaluation bleeds into the second run,
    // re-evaluation could produce incorrect results.
    const sum = ce.expr(['Sum', 'j', ['Limits', 'j', 1, 4]]);
    expect(sum.evaluate().valueOf()).toEqual(10);
    expect(sum.evaluate().valueOf()).toEqual(10);
  });

  test('Product scope isolation — index not visible after evaluation', () => {
    // After evaluating Product(m, Limits(m, 1, 5)) = 120,
    // m should not be visible in the outer scope.
    ce.expr(['Product', 'm', ['Limits', 'm', 1, 5]]).evaluate();
    expect(ce.expr('m').value?.toString()).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// FUNCTIONS: edge cases
// ─────────────────────────────────────────────────────────────────────────
describe('FUNCTIONS: edge cases', () => {
  test('calling a function with too many arguments is an error value', () => {
    // f(x) = x * 2 — only one parameter
    ce.pushScope();
    try {
      ce.declare('edge_f', 'function');
      ce.assign(
        'edge_f',
        ce.expr(['Function', ['Multiply', 'edge_x', 2], 'edge_x'])
      );
      // Calling with two arguments is an `unexpected-argument` error value
      // (it used to throw "Too many arguments").
      expect(ce.expr(['edge_f', 3, 4]).evaluate().json).toEqual([
        'Error',
        "'unexpected-argument'",
        "'4'",
        ['ErrorTrace', ['ErrorFrame', "'edge_f'", 2]],
      ]);
    } finally {
      ce.popScope();
    }
  });

  test('assumptions in outer scope are visible when evaluating inside a Block', () => {
    // ce.assume('isc_a > 0') sets a context assumption.
    // When a Block evaluates 'isc_a', it should resolve correctly since _inScope
    // now inherits parent assumptions.
    ce.pushScope();
    try {
      ce.assume(ce.expr(['Greater', 'isc_a', 0]));
      // Evaluate a Block that references isc_a — the sign should reflect the assumption
      const sign = ce.expr(['Block', 'isc_a']).evaluate().sgn;
      expect(sign).toBe('positive');
    } finally {
      ce.popScope();
    }
  });

  test('BigOp noAutoDeclare is cleared even when body canonicalization succeeds', () => {
    // After Sum(...) is canonicalized, the BigOp scope's noAutoDeclare should be
    // false so that ce.assign works correctly during evaluation.
    ce.pushScope();
    try {
      const sum = ce.expr(['Sum', 'bigop_k', ['Limits', 'bigop_k', 1, 3]]);
      // If noAutoDeclare were stuck at true, assigning to bigop_k during evaluation
      // would fail to find the symbol and the result would be wrong.
      expect(sum.evaluate().valueOf()).toEqual(6);
      // A second evaluation must give the same result (stale state check)
      expect(sum.evaluate().valueOf()).toEqual(6);
    } finally {
      ce.popScope();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// BigOp + Function interaction edge cases
// ─────────────────────────────────────────────────────────────────────────
describe('BigOp + Function interaction', () => {
  test('function body containing a Sum evaluates correctly', () => {
    // f(n) = Sum(k, Limits(k, 1, n)) — function that returns a Sum
    ce.pushScope();
    try {
      ce.declare('sumfn_f', 'function');
      ce.assign(
        'sumfn_f',
        ce.expr([
          'Function',
          ['Block', ['Sum', 'sumfn_k', ['Limits', 'sumfn_k', 1, 'sumfn_n']]],
          'sumfn_n',
        ])
      );
      expect(ce.expr(['sumfn_f', 5]).evaluate().valueOf()).toEqual(15);
      expect(ce.expr(['sumfn_f', 3]).evaluate().valueOf()).toEqual(6);
    } finally {
      ce.popScope();
    }
  });

  test('Sum body that calls a user-defined function', () => {
    // g(x) = x^2, then Sum(g(k), Limits(k, 1, 4)) = 1+4+9+16 = 30
    ce.pushScope();
    try {
      ce.declare('sumcall_g', 'function');
      ce.assign(
        'sumcall_g',
        ce.expr(['Function', ['Power', 'sumcall_x', 2], 'sumcall_x'])
      );
      const result = ce
        .expr([
          'Sum',
          ['sumcall_g', 'sumcall_k'],
          ['Limits', 'sumcall_k', 1, 4],
        ])
        .evaluate()
        .valueOf();
      expect(result).toEqual(30);
    } finally {
      ce.popScope();
    }
  });

  test('nested Sums with different index variables', () => {
    // Sum(Sum(i*j, Limits(j, 1, 3)), Limits(i, 1, 2))
    // = Sum over i=1..2 of (i*1 + i*2 + i*3)
    // = Sum over i=1..2 of i*6
    // = 6 + 12 = 18
    ce.pushScope();
    try {
      const result = ce
        .expr([
          'Sum',
          [
            'Sum',
            ['Multiply', 'nested_i', 'nested_j'],
            ['Limits', 'nested_j', 1, 3],
          ],
          ['Limits', 'nested_i', 1, 2],
        ])
        .evaluate()
        .valueOf();
      expect(result).toEqual(18);
    } finally {
      ce.popScope();
    }
  });

  test('function body containing a Product evaluates correctly', () => {
    // f(n) = Product(k, Limits(k, 1, n)) — function that returns a Product (factorial)
    ce.pushScope();
    try {
      ce.declare('prodfn_f', 'function');
      ce.assign(
        'prodfn_f',
        ce.expr([
          'Function',
          [
            'Block',
            ['Product', 'prodfn_k', ['Limits', 'prodfn_k', 1, 'prodfn_n']],
          ],
          'prodfn_n',
        ])
      );
      expect(ce.expr(['prodfn_f', 5]).evaluate().valueOf()).toEqual(120);
      expect(ce.expr(['prodfn_f', 3]).evaluate().valueOf()).toEqual(6);
    } finally {
      ce.popScope();
    }
  });

  test('closure capturing a BigOp result', () => {
    // f(n) = Block(total = Sum(k, Limits(k, 1, n)), Function(Add(total, y), y))
    // f(3) should return a function g where g(y) = 6 + y
    ce.pushScope();
    try {
      // No `scope` declared: the returned closure only READS
      // `clbigop_total`, so the body's initializing write stays confined and
      // the default-`!scope` ceiling accepts a bare declaration
      // (docs/EFFECTS-MODEL.md, "The confinement rule is a dominance
      // condition").
      ce.declare('clbigop_f', '(number) -> function');
      ce.assign(
        'clbigop_f',
        ce.expr([
          'Function',
          [
            'Block',
            ['Declare', 'clbigop_total', 'number', ['Sum', 'clbigop_k', ['Limits', 'clbigop_k', 1, 'clbigop_n']],],
            [
              'Function',
              ['Block', ['Add', 'clbigop_total', 'clbigop_y']],
              'clbigop_y',
            ],
          ],
          'clbigop_n',
        ])
      );
      // f(3) → g where g(y) = 6 + y (since Sum(k, 1..3) = 6)
      const g = ce.expr(['clbigop_f', 3]).evaluate();
      expect(g.operator).toEqual('Function');
      // g(10) = 6 + 10 = 16
      ce.declare('clbigop_g', 'function');
      ce.assign('clbigop_g', g);
      expect(ce.expr(['clbigop_g', 10]).evaluate().valueOf()).toEqual(16);
      // g(0) = 6 + 0 = 6
      expect(ce.expr(['clbigop_g', 0]).evaluate().valueOf()).toEqual(6);
    } finally {
      ce.popScope();
    }
  });

  test('repeated calls to function-containing-Sum are independent', () => {
    // Ensure no stale state between calls: f(n) = Sum(k, Limits(k, 1, n))
    ce.pushScope();
    try {
      ce.declare('repsum_f', 'function');
      ce.assign(
        'repsum_f',
        ce.expr([
          'Function',
          ['Block', ['Sum', 'repsum_k', ['Limits', 'repsum_k', 1, 'repsum_n']]],
          'repsum_n',
        ])
      );
      expect(ce.expr(['repsum_f', 4]).evaluate().valueOf()).toEqual(10);
      expect(ce.expr(['repsum_f', 4]).evaluate().valueOf()).toEqual(10);
      expect(ce.expr(['repsum_f', 2]).evaluate().valueOf()).toEqual(3);
    } finally {
      ce.popScope();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// REGRESSION: forget() should clear values introduced by assume()
// ─────────────────────────────────────────────────────────────────────────
describe('REGRESSION: forget() clears assume() values', () => {
  test('forget() undoes an assume() equality in the same scope', () => {
    // After ce.assume('x = 5'), ce.forget('x') must revert x to unknown.
    ce.pushScope();
    try {
      ce.assume(ce.expr(['Equal', 'fgt_x', 5]));
      expect(ce.expr('fgt_x').evaluate().valueOf()).toEqual(5);
      ce.forget('fgt_x');
      expect(ce.expr('fgt_x').evaluate().json).toEqual('fgt_x');
    } finally {
      ce.popScope();
    }
  });

  test('popScope() clears values set by assume() in an inner scope', () => {
    // This tests that scoped assumptions are properly contained.
    ce.pushScope();
    ce.assume(ce.expr(['Equal', 'fgt_y', 10]));
    expect(ce.expr('fgt_y').evaluate().valueOf()).toEqual(10);
    ce.popScope();
    // fgt_y was never declared outside this scope, so evaluates to itself
    expect(ce.expr('fgt_y').evaluate().json).toEqual('fgt_y');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Additional edge cases for scoping correctness
// ─────────────────────────────────────────────────────────────────────────
describe('DEEP NESTING AND SHADOWING', () => {
  test('three-level variable shadowing resolves innermost', () => {
    // Outer: x=1, Middle: x=2, Inner: x=3. Reading x in inner returns 3.
    ce.pushScope();
    try {
      ce.declare('deep_x', { value: 1 });
      ce.pushScope();
      try {
        ce.declare('deep_x', { value: 2 });
        ce.pushScope();
        try {
          ce.declare('deep_x', { value: 3 });
          expect(ce.expr('deep_x').evaluate().valueOf()).toEqual(3);
        } finally {
          ce.popScope();
        }
        // Middle scope: x=2
        expect(ce.expr('deep_x').evaluate().valueOf()).toEqual(2);
      } finally {
        ce.popScope();
      }
      // Outer scope: x=1
      expect(ce.expr('deep_x').evaluate().valueOf()).toEqual(1);
    } finally {
      ce.popScope();
    }
  });

  test('partial shadowing: middle scope skips, inner scope reads from outer', () => {
    // Outer: x=10, Middle: no x, Inner: reads x → should be 10
    ce.pushScope();
    try {
      ce.declare('ps_x', { value: 10 });
      ce.pushScope();
      try {
        // Middle scope: y declared but not x
        ce.declare('ps_y', { value: 20 });
        ce.pushScope();
        try {
          // Inner scope: reads x (skips middle, finds outer)
          expect(ce.expr('ps_x').evaluate().valueOf()).toEqual(10);
          expect(ce.expr('ps_y').evaluate().valueOf()).toEqual(20);
        } finally {
          ce.popScope();
        }
      } finally {
        ce.popScope();
      }
    } finally {
      ce.popScope();
    }
  });
});

describe('FUNCTION INSIDE BIGOP', () => {
  test('function defined in Sum body captures index variable', () => {
    // Sum(Apply(Function(Block(Multiply(x, k)), x), 2), Limits(k, 1, 3))
    // = Apply(x->x*1, 2) + Apply(x->x*2, 2) + Apply(x->x*3, 2)
    // = 2 + 4 + 6 = 12
    ce.pushScope();
    try {
      const result = ce
        .expr([
          'Sum',
          [
            'Apply',
            ['Function', ['Block', ['Multiply', 'fib_x', 'fib_k']], 'fib_x'],
            2,
          ],
          ['Limits', 'fib_k', 1, 3],
        ])
        .evaluate()
        .valueOf();
      expect(result).toEqual(12);
    } finally {
      ce.popScope();
    }
  });

  test('BigOp with free variable mutation during evaluation', () => {
    // Sum(k, Limits(k, 1, 4)) with an outer variable 'acc' that exists
    // but is NOT mutated by the Sum body — ensures Sum doesn't pollute.
    ce.pushScope();
    try {
      ce.declare('bfv_acc', { value: 100 });
      const sum = ce.expr(['Sum', 'bfv_k', ['Limits', 'bfv_k', 1, 4]]);
      expect(sum.evaluate().valueOf()).toEqual(10);
      // acc should still be 100 — Sum evaluation doesn't pollute outer scope
      expect(ce.expr('bfv_acc').evaluate().valueOf()).toEqual(100);
    } finally {
      ce.popScope();
    }
  });
});

describe('SCOPE CHAIN INTEGRITY', () => {
  test('mutation in defining scope visible through closure', () => {
    // x=5, f()=x, x=99, f() → 99 (by-reference capture)
    ce.pushScope();
    try {
      ce.declare('mut_x', { value: 5 });
      ce.declare('mut_f', 'function');
      ce.assign('mut_f', ce.expr(['Function', ['Block', 'mut_x']]));
      expect(ce.expr(['mut_f']).evaluate().valueOf()).toEqual(5);
      ce.assign('mut_x', 99);
      expect(ce.expr(['mut_f']).evaluate().valueOf()).toEqual(99);
    } finally {
      ce.popScope();
    }
  });

  test('re-declaration in calling scope invisible to function', () => {
    // x=5, f()=x defined in outer scope.
    // Inner scope: x=42, call f() → should still see 5 (lexical).
    ce.pushScope();
    try {
      ce.declare('inv_x', { value: 5 });
      ce.declare('inv_f', 'function');
      ce.assign('inv_f', ce.expr(['Function', ['Block', 'inv_x']]));
      ce.pushScope();
      try {
        ce.declare('inv_x', { value: 42 });
        expect(ce.expr(['inv_f']).evaluate().valueOf()).toEqual(5);
      } finally {
        ce.popScope();
      }
    } finally {
      ce.popScope();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Nested BigOps with overlapping index names
// ─────────────────────────────────────────────────────────────────────────
describe('NESTED BIGOPS WITH SAME INDEX NAME', () => {
  test('nested Sums with same index variable name', () => {
    // Sum(Sum(k, Limits(k, 1, 3)), Limits(k, 1, 2))
    // Inner: Sum(k, k=1..3) = 6 for each outer iteration.
    // Outer: 6 + 6 = 12
    // The inner k must shadow the outer k during inner evaluation.
    ce.pushScope();
    try {
      const result = ce
        .expr([
          'Sum',
          ['Sum', 'sameIdx_k', ['Limits', 'sameIdx_k', 1, 3]],
          ['Limits', 'sameIdx_k', 1, 2],
        ])
        .evaluate()
        .valueOf();
      expect(result).toEqual(12);
    } finally {
      ce.popScope();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Multiple closures aliasing the same mutable variable
// ─────────────────────────────────────────────────────────────────────────
describe('MULTIPLE CLOSURES OVER SAME VARIABLE', () => {
  test('two closures see the same mutable variable', () => {
    // x = 0
    // inc() = Block(Assign(mcv_x, Add(mcv_x, 1)), mcv_x)
    // get() = Block(mcv_x)
    // inc() → 1, get() → 1, inc() → 2, get() → 2
    ce.pushScope();
    try {
      ce.declare('mcv_x', { type: 'integer', value: 0 });
      // `scope` declared on the writer (the default-`!scope` ceiling); the
      // reader stays bare.
      ce.declare('mcv_inc', '() scope -> integer');
      ce.declare('mcv_get', 'function');
      ce.assign(
        'mcv_inc',
        ce.expr([
          'Function',
          ['Block', ['Assign', 'mcv_x', ['Add', 'mcv_x', 1]], 'mcv_x'],
        ])
      );
      ce.assign('mcv_get', ce.expr(['Function', ['Block', 'mcv_x']]));
      expect(ce.expr(['mcv_inc']).evaluate().valueOf()).toEqual(1);
      expect(ce.expr(['mcv_get']).evaluate().valueOf()).toEqual(1);
      expect(ce.expr(['mcv_inc']).evaluate().valueOf()).toEqual(2);
      expect(ce.expr(['mcv_get']).evaluate().valueOf()).toEqual(2);
    } finally {
      ce.popScope();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Empty Block evaluation
// ─────────────────────────────────────────────────────────────────────────
describe('BLOCK EVALUATION', () => {
  test('Block with single expression returns that expression', () => {
    const result = ce.expr(['Block', 42]).evaluate();
    expect(result.valueOf()).toEqual(42);
  });

  test('Block returns the last evaluated expression', () => {
    const result = ce.expr(['Block', 1, 2, 3]).evaluate();
    expect(result.valueOf()).toEqual(3);
  });

  test('an EMPTY Block is canonical, typed `nothing`, and evaluates to Nothing', () => {
    // `canonicalBlock` used to decline zero operands, which left the node
    // non-canonical and unbound: neither its type handler nor its evaluate
    // handler ran, so the block evaluated to itself (printed `{}`).
    const block = ce.box(['Block']);
    expect(block.isCanonical).toBe(true);
    expect(block.isScoped).toBe(true);
    expect(block.type.toString()).toBe('nothing');
    expect(block.evaluate().json).toBe('Nothing');
  });

  test('a Declare that re-declares a name of the same scope is an error value', () => {
    // Ruled 2026-09-05: an earlier Declare of the block, a parameter of the
    // function literal whose body the block is, or the index of the binder
    // whose body the block is. The statement canonicalizes to the error and
    // the rest of the block still canonicalizes.
    const engine = new ComputeEngine();
    const dup = engine.box([
      'Block',
      ['Declare', 'a', "'unknown'", 1],
      ['Declare', 'a', "'unknown'", 2],
      'a',
    ]);
    expect(dup.ops![1].json).toEqual([
      'Error',
      ['ErrorCode', "'variable-redeclaration'", "'a'"],
    ]);
    const param = engine.box([
      'Function',
      ['Block', ['Declare', 'x', "'unknown'", 10], 'x'],
      'x',
    ]);
    expect(param.op1.ops![0].operator).toBe('Error');
    const loop = engine.box([
      'Loop',
      ['Block', ['Declare', 'k', "'unknown'", 1]],
      ['Element', 'k', ['Range', 1, 3]],
    ]);
    expect(loop.op1.ops![0].operator).toBe('Error');
    // A nested block shadows the loop index legally.
    const nested = engine.box([
      'Loop',
      ['Block', ['Block', ['Declare', 'k', "'unknown'", 1]]],
      ['Element', 'k', ['Range', 1, 3]],
    ]);
    expect(nested.op1.ops![0].ops![0].operator).toBe('Declare');
  });

  test('If with an EMPTY Block arm evaluates the arm to Nothing', () => {
    const taken = ce.box(['If', ['Less', 1, 2], ['Block']]).evaluate();
    expect(taken.json).toBe('Nothing');
    // The not-taken arm with no `else` keeps the no-selection convention.
    const skipped = ce.box(['If', ['Greater', 1, 2], ['Block']]).evaluate();
    expect(skipped.json).toBe('Missing');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// BigOp with symbolic (non-numeric) limits stays symbolic
// ─────────────────────────────────────────────────────────────────────────
describe('BIGOP WITH SYMBOLIC LIMITS', () => {
  test('Sum with symbolic upper bound stays symbolic until assigned', () => {
    // Sum(k, Limits(k, 1, n)) where n is not assigned — should stay symbolic
    ce.pushScope();
    try {
      const sum = ce.expr(['Sum', 'sym_k', ['Limits', 'sym_k', 1, 'sym_n']]);
      const result = sum.evaluate();
      // Should not evaluate to a number — either stays as Sum or returns NaN
      // The important thing is it doesn't crash
      expect(result).toBeDefined();
      // When n is assigned, it should evaluate correctly
      // sym_n was auto-declared by canonicalization (promoted to parent scope via noAutoDeclare)
      ce.assign('sym_n', 4);
      const result2 = sum.evaluate();
      expect(result2.valueOf()).toEqual(10);
    } finally {
      ce.popScope();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Recursive closure capture: a recursive function that returns closures
// ─────────────────────────────────────────────────────────────────────────
describe('RECURSIVE CLOSURE CAPTURE', () => {
  test('recursive function producing closures captures params correctly', () => {
    // makeAdder(n) = if n <= 0 then Function(x, x) else Function(Add(x, n), x)
    // Each call at a different recursion depth should capture its own n.
    ce.pushScope();
    try {
      ce.declare('rcc_makeAdder', 'function');
      ce.assign(
        'rcc_makeAdder',
        ce.expr([
          'Function',
          [
            'Block',
            [
              'If',
              ['LessEqual', 'rcc_n', 0],
              ['Function', ['Block', 'rcc_x'], 'rcc_x'],
              ['Function', ['Block', ['Add', 'rcc_x', 'rcc_n']], 'rcc_x'],
            ],
          ],
          'rcc_n',
        ])
      );

      // makeAdder(3) → g where g(x) = x + 3
      const g = ce.expr(['rcc_makeAdder', 3]).evaluate();
      ce.declare('rcc_g', 'function');
      ce.assign('rcc_g', g);
      expect(ce.expr(['rcc_g', 10]).evaluate().valueOf()).toEqual(13);

      // makeAdder(7) → h where h(x) = x + 7 — different closure, different n
      const h = ce.expr(['rcc_makeAdder', 7]).evaluate();
      ce.declare('rcc_h', 'function');
      ce.assign('rcc_h', h);
      expect(ce.expr(['rcc_h', 10]).evaluate().valueOf()).toEqual(17);

      // g and h are independent closures — calling h doesn't affect g
      expect(ce.expr(['rcc_g', 10]).evaluate().valueOf()).toEqual(13);
    } finally {
      ce.popScope();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Additional edge cases for scope robustness
// ─────────────────────────────────────────────────────────────────────────
describe('SCOPE EDGE CASES', () => {
  test('nested BigOps with same index variable name (shadowing)', () => {
    // Sum(Sum(k, Limits(k, 1, 3)), Limits(k, 1, 2))
    // Inner sum: k=1+2+3 = 6 for each iteration
    // Outer sum: 6 + 6 = 12
    // The inner k must shadow the outer k during inner evaluation.
    ce.pushScope();
    try {
      const result = ce
        .expr([
          'Sum',
          ['Sum', 'shad_k', ['Limits', 'shad_k', 1, 3]],
          ['Limits', 'shad_k', 1, 2],
        ])
        .evaluate()
        .valueOf();
      expect(result).toEqual(12);
    } finally {
      ce.popScope();
    }
  });

  test('re-declaration after forget() succeeds', () => {
    ce.pushScope();
    try {
      ce.declare('redecl_x', { type: 'integer', value: 5 });
      expect(ce.expr('redecl_x').evaluate().valueOf()).toEqual(5);

      ce.forget('redecl_x');
      // After forget, value is cleared but symbol still declared in this scope
      // Assigning a new value should work
      ce.assign('redecl_x', 42);
      expect(ce.expr('redecl_x').evaluate().valueOf()).toEqual(42);
    } finally {
      ce.popScope();
    }
  });

  test('scope cleanup after evaluation error in function', () => {
    // If a function body throws during evaluation, or the call answers an
    // error value, the scope should still be properly cleaned up (no leaked
    // scope frames).
    const stackDepthBefore = ce._evalContextStack.length;
    ce.pushScope();
    try {
      ce.declare('err_f', 'function');
      ce.assign('err_f', ['Function', ['Block', ['Add', 'err_x', 1]], 'err_x']);

      // Normal call should work
      expect(ce.expr(['err_f', 5]).evaluate().valueOf()).toEqual(6);

      // Too many arguments is an error value, and must not leak scope frames
      expect(ce.expr(['err_f', 1, 2]).evaluate().operator).toBe('Error');

      // A body that throws by contract (a `CountIf` predicate that does not
      // return a boolean) unwinds through the call without leaking scope
      // frames.
      ce.declare('err_p', 'any');
      ce.assign('err_p', ['Function', 'err_z', 'err_z']);
      ce.assign('err_g', [
        'Function',
        ['Block', ['CountIf', ['List', 1, 2, 3], 'err_p']],
      ]);
      expect(() => ce.expr(['err_g']).evaluate()).toThrow(/must return/);
    } finally {
      ce.popScope();
    }
    // Stack depth should be restored to what it was before
    expect(ce._evalContextStack.length).toEqual(stackDepthBefore);
  });

  test('mutation after function definition is visible (by-reference)', () => {
    ce.pushScope();
    try {
      ce.declare('mut_c', { value: 10 });
      ce.declare('mut_f', 'function');
      ce.assign('mut_f', [
        'Function',
        ['Block', ['Add', 'mut_x', 'mut_c']],
        'mut_x',
      ]);

      // f(1) = 1 + 10 = 11
      expect(ce.expr(['mut_f', 1]).evaluate().valueOf()).toEqual(11);

      // Mutate c after defining f
      ce.assign('mut_c', 99);

      // f(1) should see the new c = 99 → 1 + 99 = 100
      expect(ce.expr(['mut_f', 1]).evaluate().valueOf()).toEqual(100);
    } finally {
      ce.popScope();
    }
  });
});
