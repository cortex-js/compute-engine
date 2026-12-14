import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';

/**
 * `ce.declare(name, patch, { extend: true })` — issue #394.
 *
 * Extend mode builds a NEW definition from the operator definition visible
 * for `name` and the fields of `patch`, and installs it in the target scope.
 * A field the patch does not name keeps its value; `signature` replaces the
 * signature, `addSignature` adds an overload (`old & new`). The new signature
 * must be a subtype of the old one. A fresh engine is used per test, since a
 * declaration lasts for the engine's lifetime.
 */

describe('declare extend: the SetMinus example of the issue', () => {
  test('a wider signature keeps evaluate, collection and description', () => {
    const ce = new ComputeEngine();
    const before = ce.lookupDefinition('SetMinus')!.operator!;
    expect(ce.box(['SetMinus', 5, 2]).isValid).toBe(false);

    ce.declare(
      'SetMinus',
      { signature: '(value, value*) -> set' },
      { extend: true }
    );

    const after = ce.lookupDefinition('SetMinus')!.operator!;
    expect(after).not.toBe(before);
    expect(after.signature.toString()).toBe('(value, value*) -> set');
    expect(after.description).toEqual(before.description);
    expect(after.wikidata).toEqual(before.wikidata);
    expect(after.evaluate).toBe(before.evaluate);
    expect(after.canonical).toBe(before.canonical);

    // The wider signature is the one calls validate against
    expect(ce.box(['SetMinus', 5, 2]).isValid).toBe(true);

    // `evaluate` and `collection` are still there
    const diff = ce.box(['SetMinus', ['Set', 1, 2, 3], ['Set', 2]]);
    expect(diff.evaluate().json).toEqual(['Set', 1, 3]);
    expect(diff.isCollection).toBe(true);
  });

  test('the old definition object is not mutated', () => {
    const ce = new ComputeEngine();
    const before = ce.lookupDefinition('SetMinus')!.operator!;
    const oldSignature = before.signature.toString();
    ce.declare(
      'SetMinus',
      { signature: '(value, value*) -> set' },
      { extend: true }
    );
    expect(before.signature.toString()).toBe(oldSignature);
  });

  test('an expression boxed before the extension keeps the old definition', () => {
    const ce = new ComputeEngine();
    const diff = ce.box(['SetMinus', ['Set', 1, 2, 3], ['Set', 2]]);
    const before = diff.operatorDefinition;
    ce.declare(
      'SetMinus',
      { signature: '(value, value*) -> set' },
      { extend: true }
    );
    expect(diff.operatorDefinition).toBe(before);
    expect(diff.evaluate().json).toEqual(['Set', 1, 3]);
    expect(diff.isCollection).toBe(true);
    // A new boxing uses the new definition
    expect(
      ce.box(['SetMinus', ['Set', 1, 2, 3], ['Set', 2]]).operatorDefinition
    ).toBe(ce.lookupDefinition('SetMinus')!.operator);
  });

  test('a plain redeclaration still replaces the whole definition', () => {
    // The behavior the issue reports, unchanged without `extend`.
    const ce = new ComputeEngine();
    ce.declare('SetMinus', { signature: '(value, value*) -> set' });
    expect(ce.lookupDefinition('SetMinus')!.operator!.evaluate).toBeUndefined();
  });
});

describe('declare extend: names declared by a library', () => {
  test('two extensions of the same name both succeed (the Basis example)', () => {
    const ce = new ComputeEngine();
    ce.declare('Basis', { signature: '(any) -> any', description: 'first' });

    // A plain redeclaration in the same scope still throws
    expect(() => ce.declare('Basis', { signature: '(any) -> any' })).toThrow(
      /already declared in this scope/
    );

    ce.declare(
      'Basis',
      { evaluate: (_ops, { engine }) => engine.number(42) },
      { extend: true }
    );
    ce.declare('Basis', { keywords: ['basis'] }, { extend: true });

    const def = ce.lookupDefinition('Basis')!.operator!;
    // The second extension sees the fields of the first one
    expect(def.description).toEqual('first');
    expect(def.keywords).toEqual(['basis']);
    expect(def.signature.toString()).toBe('(any) -> any');
    expect(ce.box(['Basis', 1]).evaluate().toString()).toBe('42');
  });

  test('the later handler wins', () => {
    const ce = new ComputeEngine();
    ce.declare('Twice', {
      signature: '(number) -> number',
      evaluate: (ops, { engine }) => engine.number(1),
    });
    ce.declare(
      'Twice',
      { evaluate: (ops, { engine }) => engine.number(2) },
      { extend: true }
    );
    expect(ce.box(['Twice', 5]).evaluate().toString()).toBe('2');
    ce.declare(
      'Twice',
      { evaluate: (ops, { engine }) => engine.number(3) },
      { extend: true }
    );
    expect(ce.box(['Twice', 5]).evaluate().toString()).toBe('3');
  });

  test('addSignature adds an overload', () => {
    const ce = new ComputeEngine();
    ce.declare('Basis', {
      signature: '(integer) -> integer',
      evaluate: (ops, { engine }) => engine.number(ops.length),
    });
    expect(ce.box(['Basis', 1, 2]).isValid).toBe(false);

    ce.declare(
      'Basis',
      { addSignature: '(string, string) -> string' },
      { extend: true }
    );
    const def = ce.lookupDefinition('Basis')!.operator!;
    expect(def.signature.toString()).toBe(
      '((integer) -> integer) & ((string, string) -> string)'
    );
    expect(ce.box(['Basis', 1]).isValid).toBe(true);
    expect(ce.box(['Basis', 1]).type.toString()).toBe('integer');
    expect(ce.box(['Basis', { str: 'a' }, { str: 'b' }]).isValid).toBe(true);
    expect(ce.box(['Basis', { str: 'a' }, { str: 'b' }]).type.toString()).toBe(
      'string'
    );
    expect(ce.box(['Basis', 1, 2]).isValid).toBe(false);
    // The handler is kept
    expect(ce.box(['Basis', 7]).evaluate().toString()).toBe('1');

    // A third overload extends the overload set, without nesting it
    ce.declare('Basis', { addSignature: '() -> boolean' }, { extend: true });
    expect(ce.lookupDefinition('Basis')!.operator!.signature.toString()).toBe(
      '((integer) -> integer) & ((string, string) -> string) & (() -> boolean)'
    );
  });

  test('signature and addSignature together are refused', () => {
    const ce = new ComputeEngine();
    ce.declare('Basis', { signature: '(integer) -> integer' });
    expect(() =>
      ce.declare(
        'Basis',
        {
          signature: '(number) -> integer',
          addSignature: '(string) -> string',
        },
        { extend: true }
      )
    ).toThrow(/either `signature` or `addSignature`/);
  });
});

describe('declare extend: the subtype rule', () => {
  test('a signature that is not a subtype is refused, and nothing is installed', () => {
    const ce = new ComputeEngine();
    ce.declare('Q', { signature: '(value+) -> value' });
    const before = ce.lookupDefinition('Q')!.operator!;
    expect(() =>
      ce.declare('Q', { signature: '(any*) -> any' }, { extend: true })
    ).toThrow(/is not a subtype of the current signature `\(value\+\) -> value`/);
    expect(ce.lookupDefinition('Q')!.operator).toBe(before);
  });

  test('a narrower parameter is refused', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare(
        'SetMinus',
        { signature: '(set<integer>, value*) -> set' },
        { extend: true }
      )
    ).toThrow(/is not a subtype/);
    expect(ce.box(['SetMinus', ['Set', 1, 2, 3], ['Set', 2]]).isValid).toBe(
      true
    );
  });

  test('a narrower result is accepted', () => {
    const ce = new ComputeEngine();
    ce.declare('R', { signature: '(number) -> number' });
    ce.declare('R', { signature: '(number) -> integer' }, { extend: true });
    expect(ce.lookupDefinition('R')!.operator!.signature.toString()).toBe(
      '(number) -> integer'
    );
  });

  test('an overload whose arm is invalid is refused', () => {
    // `old & new` is always a subtype of `old`, but the arms must still be
    // distinguishable.
    const ce = new ComputeEngine();
    ce.declare('R', { signature: '(number) -> number' });
    expect(() =>
      ce.declare(
        'R',
        { addSignature: '(number) random -> number' },
        { extend: true }
      )
    ).toThrow(/differ only by their effects/);
    // The failed extension leaves the extended definition in place
    expect(ce.lookupDefinition('R')!.operator!.signature.toString()).toBe(
      '(number) -> number'
    );
  });

  test('a plain declaration that fails leaves no placeholder binding', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('S', {
        signature: '(number) -> number',
        commutative: true,
        canonical: () => null,
      })
    ).toThrow(/incompatible/);
    expect(ce.lookupDefinition('S')).toBeUndefined();
  });
});

describe('declare extend: errors', () => {
  test('a name with no definition', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('NotDeclared', { description: 'x' }, { extend: true })
    ).toThrow(/Cannot extend `NotDeclared`: it has no definition to extend/);
  });

  test('a value definition', () => {
    const ce = new ComputeEngine();
    ce.declare('v', { value: 5 });
    expect(() =>
      ce.declare('v', { description: 'x' } as any, { extend: true })
    ).toThrow(/declared as a value/);
    expect(ce.box('v').evaluate().toString()).toBe('5');
  });

  test('a type instead of a patch', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('SetMinus', '(value, value*) -> set' as any, {
        extend: true,
      })
    ).toThrow(/must be an object/);
  });

  test('a misspelled field is still refused', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('SetMinus', { evaluete: () => undefined } as any, {
        extend: true,
      })
    ).toThrow(/evaluete/);
  });

  test('a function defined by clauses', () => {
    const ce = new ComputeEngine();
    ce.box([
      'DefineFunction',
      'fact',
      ['Function', 1, ['Typed', 'z', { str: '0' }]],
    ]).evaluate();
    ce.box([
      'DefineFunction',
      'fact',
      [
        'Function',
        ['Multiply', 'n', ['fact', ['Subtract', 'n', 1]]],
        ['Typed', 'n', { str: 'integer' }],
      ],
    ]).evaluate();
    expect(ce.box(['fact', 5]).evaluate().toString()).toBe('120');
    expect(
      (ce.lookupDefinition('fact')!.operator as any)._isMultiClause
    ).toBe(true);
    expect(() =>
      ce.declare('fact', { description: 'x' }, { extend: true })
    ).toThrow(/defined by clauses/);
  });
});

describe('declare extend: user functions', () => {
  test('a function assigned from a literal stays a user function', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.parse('x \\mapsto x^2'));
    ce.declare('f', { description: 'square' }, { extend: true });
    const def = ce.lookupDefinition('f')!.operator!;
    expect(def.description).toBe('square');
    expect(def.lambda).toBeDefined();
    expect(ce.parse('f(3)').evaluate().toString()).toBe('9');
    // Broadcasting over a list, as for any user function
    expect(ce.parse('f([1, 2, 3])').evaluate().toString()).toBe('[1,4,9]');
  });

  test('a function defined with := and a wider declared signature', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '(integer) -> number',
      evaluate: ce.parse('x \\mapsto 2x'),
    });
    expect(ce.box(['h', 1.5]).isValid).toBe(false);
    ce.declare('h', { signature: '(number) -> number' }, { extend: true });
    expect(ce.box(['h', 1.5]).isValid).toBe(true);
    expect(ce.box(['h', 1.5]).evaluate().toString()).toBe('3');
    expect(ce.lookupDefinition('h')!.operator!.lambda).toBeDefined();
  });

  test('an impure user function stays impure when its signature changes', () => {
    const ce = new ComputeEngine();
    ce.declare('Noise', {
      signature: '(number) -> number',
      pure: false,
      evaluate: (ops, { engine }) => engine.number(1),
    });
    expect(ce.lookupDefinition('Noise')!.operator!.pure).toBe(false);
    ce.declare('Noise', { signature: '(value) -> number' }, { extend: true });
    expect(ce.lookupDefinition('Noise')!.operator!.pure).toBe(false);
  });

  test('a built-in drawing operator keeps its effects', () => {
    const ce = new ComputeEngine();
    const before = ce.lookupDefinition('Random')!.operator!;
    expect(before.drawsRandom).toBe(true);
    ce.declare('Random', { description: 'random' }, { extend: true });
    expect(ce.lookupDefinition('Random')!.operator!.drawsRandom).toBe(true);
  });
});

describe('declare extend: a collection operator', () => {
  test('Union keeps its collection handlers', () => {
    const ce = new ComputeEngine();
    ce.declare('Union', { description: 'set union' }, { extend: true });
    const u = ce.box(['Union', ['Set', 1, 2], ['Set', 2, 3]]);
    expect(u.isCollection).toBe(true);
    expect(u.evaluate().json).toEqual(['Set', 1, 2, 3]);
    expect(ce.lookupDefinition('Union')!.operator!.description).toBe(
      'set union'
    );
  });
});

describe('declare extend: scopes', () => {
  test('an extension in a child scope shadows, and pop restores', () => {
    const ce = new ComputeEngine();
    const before = ce.lookupDefinition('SetMinus')!.operator!;
    ce.pushScope();
    ce.declare(
      'SetMinus',
      { signature: '(value, value*) -> set' },
      { extend: true }
    );
    expect(ce.box(['SetMinus', 5, 2]).isValid).toBe(true);
    ce.popScope();
    expect(ce.lookupDefinition('SetMinus')!.operator).toBe(before);
    expect(ce.box(['SetMinus', 5, 2]).isValid).toBe(false);
  });

  test('the `scope` option selects the target scope', () => {
    const ce = new ComputeEngine();
    const outer = ce.context.lexicalScope;
    ce.declare('Basis', { signature: '(any) -> any' });
    ce.pushScope();
    ce.declare(
      'Basis',
      { description: 'outer' },
      { extend: true, scope: outer }
    );
    ce.popScope();
    expect(ce.lookupDefinition('Basis')!.operator!.description).toBe('outer');
  });

  test('a scope as the third argument still works', () => {
    const ce = new ComputeEngine();
    ce.declare('n9', 'integer', ce.context.lexicalScope);
    ce.declare('n10', 'integer', { scope: ce.context.lexicalScope });
    expect(ce.box('n9').type.toString()).toBe('integer');
    expect(ce.box('n10').type.toString()).toBe('integer');
  });
});

describe('declare extend: a standard-library operator stays a library operator', () => {
  // `D`, compilation and the canonical folds read a library operator by its
  // name, and treat a user definition with the same name as a shadow
  // (`shadowsLibraryName`, `library-shadowing.ts`). An extension that keeps
  // the library's `evaluate`, `canonical`, `compile` and `derivative` is not
  // a shadow.
  test('Sin extended with a description', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'real');
    ce.declare('Sin', { description: 'the sine' }, { extend: true });
    expect(ce.lookupDefinition('Sin')!.operator!.description).toBe(
      'the sine'
    );
    expect(ce.box(['D', ['Sin', 'x'], 'x']).evaluate().toString()).toBe(
      'cos(x)'
    );
    const f = compile(ce.box(['Sin', 'y']));
    expect(f.success).toBe(true);
    expect(f.run!({ y: 1 })).toBeCloseTo(Math.sin(1), 12);
    expect(ce.parse('\\sin(\\pi/6)').evaluate().toString()).toBe('1/2');
  });

  test('a second extension of the extension is still the library operator', () => {
    const ce = new ComputeEngine();
    ce.declare('Sin', { description: 'the sine' }, { extend: true });
    ce.declare('Sin', { keywords: ['sine'] }, { extend: true });
    expect(ce.box(['D', ['Sin', 'x'], 'x']).evaluate().toString()).toBe(
      'cos(x)'
    );
  });

  test('Sin extended with a new evaluate handler is a user definition', () => {
    // The new handler replaces a part that `D` and the compiler read from
    // the library, so the extension shadows the library name, as a plain
    // `ce.declare('Sin', …)` does: `D` differentiates what the handler
    // gives (the constant 7), and compilation falls back to the interpreter.
    const ce = new ComputeEngine();
    ce.declare('y', 'real');
    ce.declare(
      'Sin',
      { evaluate: (_ops, { engine }) => engine.number(7) },
      { extend: true }
    );
    expect(ce.box(['Sin', 1]).evaluate().toString()).toBe('7');
    expect(ce.box(['D', ['Sin', 'x'], 'x']).evaluate().toString()).toBe('0');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // The code calls the handler (CE-1621).
      const f = compile(ce.box(['Sin', 'y']));
      expect(f.success).toBe(true);
      expect(f.hostCalls).toEqual(['Sin']);
      expect(f.run!({ y: 1 })).toBe(7);
    } finally {
      warn.mockRestore();
    }
    // A later extension that keeps the handler is still a user definition
    ce.declare('Sin', { description: 'seven' }, { extend: true });
    expect(ce.box(['D', ['Sin', 'x'], 'x']).evaluate().toString()).toBe('0');
  });

  test('Add extended with associative: false is a user definition', () => {
    // The library `canonical` handler of `Add` flattens nested sums. The
    // definition constructor removes it when the flag changes, so the
    // extension no longer computes the library canonical form, and a nested
    // `Add` is not flattened.
    const ce = new ComputeEngine();
    ce.declare('Add', { associative: false }, { extend: true });
    const def = ce.lookupDefinition('Add')!.operator!;
    expect(def.associative).toBe(false);
    expect(ce.box(['Add', ['Add', 'a', 'b'], 'c']).json).toEqual([
      'Add',
      ['Add', 'a', 'b'],
      'c',
    ]);
    // A later extension that keeps the flag does not make it the library
    // operator again
    ce.declare('Add', { description: 'sum' }, { extend: true });
    expect(ce.box(['Add', ['Add', 'a', 'b'], 'c']).json).toEqual([
      'Add',
      ['Add', 'a', 'b'],
      'c',
    ]);
  });

  test.each([
    ['Add', '+', 7, 'b + a'],
    ['Multiply', '\\times', 10, 'b * a'],
  ] as const)(
    '%s extended with commutative: false keeps the operand order',
    (op, latex, value, text) => {
      // The library `commutativeOrder` handler of `Add` requires the
      // `commutative` flag: the extension removes it instead of throwing.
      // Without the flag, neither `Add` nor `Multiply` sorts its operands.
      const ce = new ComputeEngine();
      expect(() =>
        ce.declare(op, { commutative: false }, { extend: true })
      ).not.toThrow();
      const def = ce.lookupDefinition(op)!.operator!;
      expect(def.commutative).toBe(false);
      expect(def.commutativeOrder).toBeUndefined();

      const boxed = ce.box([op, 'b', 'a']);
      expect(boxed.isCanonical).toBe(true);
      expect(boxed.json).toEqual([op, 'b', 'a']);
      expect(boxed.toString()).toBe(text);

      const parsed = ce.parse(`b ${latex} a`);
      expect(parsed.json).toEqual([op, 'b', 'a']);

      // Evaluation still works.
      ce.assign('a', 2);
      ce.assign('b', 5);
      expect(ce.box([op, 'b', 'a']).evaluate().toString()).toBe(`${value}`);
      expect(ce.parse(`b ${latex} a`).evaluate().toString()).toBe(`${value}`);
    }
  );

  // The number 1 is the identity of a product whether or not the product
  // commutes, so a Multiply declared not commutative still removes it.
  // Removing it moves no other operand.
  test('Multiply extended with commutative: false removes the factors 1', () => {
    const ce = new ComputeEngine();
    ce.declare('Multiply', { commutative: false }, { extend: true });
    expect(ce.box(['Multiply', 'b', 1, 'a']).json).toEqual([
      'Multiply',
      'b',
      'a',
    ]);
    expect(ce.box(['Multiply', 'a', 1]).json).toBe('a');
    expect(ce.box(['Multiply', 1, 1]).json).toBe(1);
    expect(
      ce.box(['Factor', ['Multiply', 'a', 'b', 'a']]).evaluate().json
    ).toEqual(['Multiply', 'a', 'b', 'a']);
  });

  // A `Multiply` declared with its own `evaluate` handler is another
  // operation: its factors 1 are operands like any other.
  test('a Multiply with its own evaluate handler keeps the factors 1', () => {
    const ce = new ComputeEngine();
    ce.declare('Multiply', {
      signature: '(number, number) -> number',
      evaluate: (_ops, { engine }) => engine.number(42),
    });
    expect(ce.box(['Multiply', 1, 2]).json).toEqual(['Multiply', 1, 2]);
    expect(ce.box(['Multiply', 1, 2]).evaluate().json).toBe(42);
  });

  test('a user function named Multiply keeps the argument 1', () => {
    const ce = new ComputeEngine();
    ce.assign('Multiply', ce.box(['Function', ['Add', 'a', 'b'], 'a', 'b']));
    expect(ce.box(['Multiply', 3, 1]).evaluate().json).toBe(4);
  });

  test('the operand order follows the visible definition of Add and Multiply', () => {
    // `sortOperands()` looks up the definition only in an engine where a
    // non-commutative `Add` or `Multiply` was declared. The lookup must
    // still find the visible definition after a scope is popped.
    const ce = new ComputeEngine();
    const other = new ComputeEngine();

    ce.pushScope();
    ce.declare('Add', { commutative: false }, { extend: true });
    expect(ce.box(['Add', 'b', 'a']).json).toEqual(['Add', 'b', 'a']);
    ce.popScope();
    expect(ce.box(['Add', 'b', 'a']).json).toEqual(['Add', 'a', 'b']);
    expect(ce.box(['Multiply', 'b', 'a']).json).toEqual(['Multiply', 'a', 'b']);

    // Another engine is not changed.
    expect(other.box(['Add', 'b', 'a']).json).toEqual(['Add', 'a', 'b']);
  });

  test('a commutativeOrder handler with commutative: false is still an error', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare(
        'Add',
        { commutative: false, commutativeOrder: () => 0 },
        { extend: true }
      )
    ).toThrow(/the `commutativeOrder` handler requires the `commutative` flag/);
  });
});

describe('declare extend: derived effects and signatures stay derived', () => {
  test('the effects of a user function are inferred again after an extension', () => {
    // `h` calls `g`, which is not declared yet: its effects are inferred as
    // `any`. When a pure `g` is declared, they are inferred again.
    for (const extend of [false, true]) {
      const ce = new ComputeEngine();
      ce.parse('h(x) := g(x)').evaluate();
      if (extend) ce.declare('h', { description: 'h' }, { extend: true });
      expect(ce.lookupDefinition('h')!.operator!.effectsDeclared).toBe(false);
      ce.declare('g', {
        signature: '(number) -> number',
        evaluate: (_ops, { engine }) => engine.number(1),
      });
      const def = ce.lookupDefinition('h')!.operator!;
      expect(def.pure).toBe(true);
      expect(def.effectsDeclared).toBe(false);
    }
  });

  test('a user function that draws keeps drawing, with inferred effects', () => {
    const ce = new ComputeEngine();
    ce.parse('r(x) := x + \\operatorname{Random}()').evaluate();
    ce.declare('r', { description: 'r' }, { extend: true });
    const def = ce.lookupDefinition('r')!.operator!;
    expect(def.effectsDeclared).toBe(false);
    expect(def.drawsRandom).toBe(true);
    expect(def.pure).toBe(false);
  });

  test('a protocol dispatcher keeps deriving its effects', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Speaker', {
      functions: { speak: '(self: Self) -> string' },
    });
    ce.declare('speak', { description: 'speak' }, { extend: true });
    const def = ce.lookupDefinition('speak')!.operator!;
    expect(def.description).toBe('speak');
    expect(def.pure).toBe(true);
    // A conformance whose implementation draws widens the dispatcher's
    // effect set
    ce.box([
      'Program',
      [
        'DeclareConformance',
        { str: 'number' },
        ['List', 'Speaker'],
        [
          'Dictionary',
          [
            'KeyValuePair',
            'speak',
            [
              'Function',
              [
                'Typed',
                ['Block', ['Random'], { str: 'r' }],
                { str: '(self: Self) -> string' },
              ],
              ['Typed', 'self', { str: 'Self' }],
            ],
          ],
        ],
      ] as any,
    ]).evaluate();
    expect(def.effects).toEqual(['random']);
    expect(def.pure).toBe(false);
  });

  test('a user function with `unknown` parameter slots still refines its signature', () => {
    // The declared signature `(unknown) -> unknown` is the skeleton the
    // reported signature is derived from. Its result follows the body when
    // `g`, which the body calls, is declared later.
    const ce = new ComputeEngine();
    ce.declare('k', {
      signature: '(unknown) -> unknown',
      evaluate: ce.parse('x \\mapsto x'),
    });
    ce.assign('k', ce.parse('x \\mapsto g(x)'));
    const before = ce.lookupDefinition('k')!.operator!;
    expect(before._signatureSkeleton).toBeDefined();
    const provenance = before._typeProvenance!.slice();

    ce.declare('k', { description: 'k' }, { extend: true });
    const def = ce.lookupDefinition('k')!.operator!;
    expect(def._signatureSkeleton).toEqual(before._signatureSkeleton);
    // The history of the signature changes is carried over
    expect(def._typeProvenance!.slice(0, provenance.length)).toEqual(
      provenance
    );

    ce.declare('g', {
      signature: '(number) -> number',
      evaluate: (_ops, { engine }) => engine.number(1),
    });
    expect(def.signature.toString()).toBe('(unknown) -> number');
  });
});

describe('declare extend: carried fields', () => {
  test('an explicit commutativeMatch is kept when commutative changes', () => {
    const ce = new ComputeEngine();
    ce.declare('Op', {
      signature: '(number, number) -> number',
      commutativeMatch: false,
    });
    expect(ce.lookupDefinition('Op')!.operator!.commutativeMatch).toBe(false);
    ce.declare('Op', { commutative: true }, { extend: true });
    const def = ce.lookupDefinition('Op')!.operator!;
    expect(def.commutative).toBe(true);
    expect(def.commutativeMatch).toBe(false);
  });

  test('addSignature given as an overload set is not nested', () => {
    const ce = new ComputeEngine();
    ce.declare('Basis', { signature: '(integer) -> integer' });
    ce.declare(
      'Basis',
      { addSignature: '((string) -> string) & (() -> boolean)' },
      { extend: true }
    );
    const type = ce.lookupDefinition('Basis')!.operator!.signature.type;
    expect(ce.type(type).toString()).toBe(
      '((integer) -> integer) & ((string) -> string) & (() -> boolean)'
    );
    // Three arms, each a signature: the serialization above flattens a
    // nested intersection, so test the structure too
    expect(typeof type === 'object' && type.kind).toBe('intersection');
    const arms = (type as { types: { kind: string }[] }).types;
    expect(arms.map((arm) => arm.kind)).toEqual([
      'signature',
      'signature',
      'signature',
    ]);
  });

  test('a signature that was only inferred can be replaced by any signature', () => {
    // An operator declared without a signature has the inferred
    // `(any*) -> unknown`, which is not a contract.
    const ce = new ComputeEngine();
    ce.declare('Sq', {
      evaluate: (ops, { engine }) => engine.number(ops[0].re ** 2),
    });
    expect(ce.lookupDefinition('Sq')!.operator!.inferredSignature).toBe(true);
    ce.declare('Sq', { signature: '(integer) -> integer' }, { extend: true });
    const def = ce.lookupDefinition('Sq')!.operator!;
    expect(def.signature.toString()).toBe('(integer) -> integer');
    expect(def.inferredSignature).toBe(false);
    expect(ce.box(['Sq', 3]).evaluate().toString()).toBe('9');
    // The new signature is a contract: a narrower one is refused
    expect(() =>
      ce.declare('Sq', { signature: '(1) -> integer' }, { extend: true })
    ).toThrow(/is not a subtype/);
  });

  test('stated effects replace the effects of the old signature', () => {
    // The old signature carries the effect set (`random`). A patch that
    // states other effects, with an implementation that matches them,
    // replaces that effect set.
    const declareDrawing = (ce: ComputeEngine) =>
      ce.declare('Draw', {
        signature: '(number) random -> number',
        evaluate: (_ops, { engine }) => engine.number(Math.random()),
      });

    let ce = new ComputeEngine();
    declareDrawing(ce);
    ce.declare('Draw', { effects: [], evaluate: ([x]) => x }, { extend: true });
    let def = ce.lookupDefinition('Draw')!.operator!;
    expect(def.signature.toString()).toBe('(number) pure -> number');
    expect(def.effects).toEqual([]);
    expect(def.drawsRandom).toBe(false);
    expect(ce.box(['Draw', 3]).evaluate().toString()).toBe('3');

    // The legacy `pure` flag states the effects too
    ce = new ComputeEngine();
    declareDrawing(ce);
    ce.declare('Draw', { pure: true, evaluate: ([x]) => x }, { extend: true });
    def = ce.lookupDefinition('Draw')!.operator!;
    expect(def.pure).toBe(true);
    expect(def.drawsRandom).toBe(false);

    // With `addSignature`, the arms of the old signature lose their effects
    ce = new ComputeEngine();
    declareDrawing(ce);
    ce.declare(
      'Draw',
      { effects: [], addSignature: '(string) -> string', evaluate: ([x]) => x },
      { extend: true }
    );
    def = ce.lookupDefinition('Draw')!.operator!;
    expect(def.effects).toEqual([]);
    expect(ce.box(['Draw', 3]).evaluate().toString()).toBe('3');
  });
});

describe('declare extend: a new evaluate gets the one it replaces (GitHub #712)', () => {
  test('the Gamma example of the issue answers one case and defers the others', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare(
      'Gamma',
      {
        evaluate: (ops, options) => {
          if (ops[0].is(-1)) {
            calls += 1;
            return ce.ComplexInfinity;
          }
          return options.inherited?.(ops, options);
        },
        compile: 'inherit',
        calculus: 'inherit',
      },
      { extend: true }
    );
    expect(ce.box(['Gamma', -1]).evaluate().toString()).toBe('~oo');
    expect(calls).toBe(1);
    expect(ce.box(['Gamma', 5]).evaluate().toString()).toBe('24');
    expect(ce.box(['Gamma', 0.5]).N().re).toBeCloseTo(Math.sqrt(Math.PI), 12);
    expect((await ce.box(['Gamma', 5]).evaluateAsync()).toString()).toBe('24');
  });

  test('two stacked extensions reach the original handler', () => {
    const ce = new ComputeEngine();
    ce.declare('F', {
      signature: '(integer) -> integer',
      evaluate: ([x]) => ce.number(x.re * 100),
    });
    ce.declare(
      'F',
      {
        evaluate: (ops, options) =>
          ops[0].is(1) ? ce.number(-1) : options.inherited?.(ops, options),
      },
      { extend: true }
    );
    ce.declare(
      'F',
      {
        evaluate: (ops, options) =>
          ops[0].is(2) ? ce.number(-2) : options.inherited?.(ops, options),
      },
      { extend: true }
    );
    expect(ce.box(['F', 1]).evaluate().re).toBe(-1);
    expect(ce.box(['F', 2]).evaluate().re).toBe(-2);
    expect(ce.box(['F', 3]).evaluate().re).toBe(300);
  });

  test('an extension of a function defined by a function literal can call it', () => {
    const ce = new ComputeEngine();
    ce.declare('g', {
      signature: '(integer) -> integer',
      evaluate: ['Function', ['Multiply', 'x', 2], 'x'],
    });
    ce.declare(
      'g',
      {
        evaluate: (ops, options) =>
          ops[0].is(0) ? ce.number(7) : options.inherited?.(ops, options),
      },
      { extend: true }
    );
    expect(ce.box(['g', 0]).evaluate().re).toBe(7);
    expect(ce.box(['g', 5]).evaluate().re).toBe(10);
  });

  test('inherited is undefined when the extended definition has no evaluate', async () => {
    const ce = new ComputeEngine();
    ce.declare('H', {
      signature: '(integer) -> integer',
      evaluateAsync: async () => ce.number(1),
    });
    let seen: unknown = 'not called';
    ce.declare(
      'H',
      {
        evaluate: (_ops, options) => {
          seen = options.inherited;
          return ce.number(2);
        },
      },
      { extend: true }
    );
    expect(ce.box(['H', 0]).evaluate().re).toBe(2);
    expect(seen).toBeUndefined();
  });

  test('a new evaluateAsync gets inheritedAsync: the old async handler, or the old evaluate', async () => {
    const ce = new ComputeEngine();
    ce.declare('A', {
      signature: '(integer) -> integer',
      evaluate: () => ce.number(1),
      evaluateAsync: async () => ce.number(2),
    });
    ce.declare(
      'A',
      {
        evaluateAsync: async (ops, options) => {
          const old = await options.inheritedAsync?.(ops, options);
          const sync = options.inherited?.(ops, options);
          return ce.number(old!.re * 10 + sync!.re);
        },
      },
      { extend: true }
    );
    expect((await ce.box(['A', 0]).evaluateAsync()).re).toBe(21);

    ce.declare('B', {
      signature: '(integer) -> integer',
      evaluate: () => ce.number(3),
    });
    ce.declare(
      'B',
      {
        evaluateAsync: async (ops, options) =>
          options.inheritedAsync?.(ops, options),
      },
      { extend: true }
    );
    expect((await ce.box(['B', 0]).evaluateAsync()).re).toBe(3);
  });

  test('a patch with no evaluate keeps the evaluate handler unchanged', () => {
    const ce = new ComputeEngine();
    const evaluate = () => ce.number(4);
    ce.declare('K', { signature: '(integer) -> integer', evaluate });
    ce.declare('K', { description: 'k' }, { extend: true });
    expect(ce.lookupDefinition('K')!.operator!.evaluate).toBe(evaluate);
  });

  test('a MathJSON evaluate reaches the library through a copy under another name', () => {
    const ce = new ComputeEngine();
    const { name: _name, ...gamma } = ce.lookupDefinition('Gamma')!
      .operator! as unknown as Record<string, unknown>;
    ce.declare('GammaLib', gamma as never);
    ce.declare(
      'Gamma',
      {
        evaluate: [
          'Function',
          ['If', ['Equal', 'x', -1], 'ComplexInfinity', ['GammaLib', 'x']],
          'x',
        ],
      },
      { extend: true }
    );
    expect(ce.box(['Gamma', -1]).evaluate().toString()).toBe('~oo');
    expect(ce.box(['Gamma', 5]).evaluate().toString()).toBe('24');
  });
});

describe('declare extend: a new evaluate also applies under evaluateAsync (CE-2980)', () => {
  test('a patch of evaluate alone replaces the old evaluateAsync', async () => {
    const ce = new ComputeEngine();
    ce.declare('F', {
      signature: '(number) -> number',
      evaluate: () => ce.number(1),
      evaluateAsync: async () => ce.number(2),
    });
    ce.declare('F', { evaluate: () => ce.number(10) }, { extend: true });
    expect(ce.box(['F', 3]).evaluate().re).toBe(10);
    expect((await ce.box(['F', 3]).evaluateAsync()).re).toBe(10);
  });

  test('a patch that states both keeps its own evaluateAsync', async () => {
    const ce = new ComputeEngine();
    ce.declare('F', {
      signature: '(number) -> number',
      evaluate: () => ce.number(1),
      evaluateAsync: async () => ce.number(2),
    });
    ce.declare(
      'F',
      {
        evaluate: () => ce.number(10),
        evaluateAsync: async () => ce.number(20),
      },
      { extend: true }
    );
    expect((await ce.box(['F', 3]).evaluateAsync()).re).toBe(20);
  });

  test('Gamma extended with compile and calculus inherit uses the new evaluate under evaluateAsync', async () => {
    const ce = new ComputeEngine();
    ce.declare(
      'Gamma',
      {
        evaluate: (ops, options) =>
          ops[0].is(3) ? ce.number(99) : options.inherited?.(ops, options),
        compile: 'inherit',
        calculus: 'inherit',
      },
      { extend: true }
    );
    expect((await ce.box(['Gamma', 3]).evaluateAsync()).re).toBe(99);
    expect((await ce.box(['Gamma', 5]).evaluateAsync()).re).toBe(24);
    // The library calculus and lowering are kept.
    expect(
      ce
        .box(['D', ['Gamma', 'x'], 'x'])
        .evaluate()
        .toString()
    ).toMatchInlineSnapshot(`"Gamma(x) * Digamma(x)"`);
    ce.declare('t', 'real');
    expect(compile(ce.box(['Gamma', 't'])).code).toMatchInlineSnapshot(
      `"_SYS.ir.gamma(_.t)"`
    );
  });
});
