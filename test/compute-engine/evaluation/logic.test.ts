import type { MathJsonExpression } from '../../../src/math-json/types';
import {
  hasTruthTableRow,
  truthTableBits,
} from '../../../src/compute-engine/symbolic/logic-utils';
import { executeEpsil } from '../../../src/epsil';
import { engine as ce } from '../../utils';

function box(expr: any) {
  return ce.expr(expr).evaluate().toString();
}

describe('Logic', () => {
  it('should evaluate True and False', () => {
    expect(box('True')).toMatchInlineSnapshot(`True`);
    expect(box('False')).toMatchInlineSnapshot(`False`);
  });

  it('should evaluate Not', () => {
    expect(box(['Not', 'True'])).toMatchInlineSnapshot(`False`);
    expect(box(['Not', 'False'])).toMatchInlineSnapshot(`True`);
  });

  it('should evaluate And', () => {
    expect(box(['And', 'True', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['And', 'True', 'False'])).toMatchInlineSnapshot(`False`);
    expect(box(['And', 'False', 'True'])).toMatchInlineSnapshot(`False`);
    expect(box(['And', 'False', 'False'])).toMatchInlineSnapshot(`False`);
  });
  it('should evaluate Or', () => {
    expect(box(['Or', 'True', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['Or', 'True', 'False'])).toMatchInlineSnapshot(`True`);
    expect(box(['Or', 'False', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['Or', 'False', 'False'])).toMatchInlineSnapshot(`False`);
  });

  it('should evaluate Implies', () => {
    expect(box(['Implies', 'True', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['Implies', 'True', 'False'])).toMatchInlineSnapshot(`False`);
    expect(box(['Implies', 'False', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['Implies', 'False', 'False'])).toMatchInlineSnapshot(`True`);
  });

  it('should evaluate Equivalent', () => {
    expect(box(['Equivalent', 'True', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['Equivalent', 'True', 'False'])).toMatchInlineSnapshot(`False`);
    expect(box(['Equivalent', 'False', 'True'])).toMatchInlineSnapshot(`False`);
    expect(box(['Equivalent', 'False', 'False'])).toMatchInlineSnapshot(`True`);
  });

  it('should evaluate Xor', () => {
    expect(box(['Xor', 'True', 'True'])).toMatchInlineSnapshot(`False`);
    expect(box(['Xor', 'True', 'False'])).toMatchInlineSnapshot(`True`);
    expect(box(['Xor', 'False', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['Xor', 'False', 'False'])).toMatchInlineSnapshot(`False`);
  });

  it('should evaluate Nand', () => {
    expect(box(['Nand', 'True', 'True'])).toMatchInlineSnapshot(`False`);
    expect(box(['Nand', 'True', 'False'])).toMatchInlineSnapshot(`True`);
    expect(box(['Nand', 'False', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['Nand', 'False', 'False'])).toMatchInlineSnapshot(`True`);
  });

  it('should evaluate Nor', () => {
    expect(box(['Nor', 'True', 'True'])).toMatchInlineSnapshot(`False`);
    expect(box(['Nor', 'True', 'False'])).toMatchInlineSnapshot(`False`);
    expect(box(['Nor', 'False', 'True'])).toMatchInlineSnapshot(`False`);
    expect(box(['Nor', 'False', 'False'])).toMatchInlineSnapshot(`True`);
  });

  // N-ary operator tests
  it('should evaluate n-ary Xor (parity)', () => {
    // XOR with 3 arguments: true when odd number are true
    expect(box(['Xor', 'True', 'True', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['Xor', 'True', 'True', 'False'])).toMatchInlineSnapshot(
      `False`
    );
    expect(box(['Xor', 'True', 'False', 'False'])).toMatchInlineSnapshot(
      `True`
    );
    expect(box(['Xor', 'False', 'False', 'False'])).toMatchInlineSnapshot(
      `False`
    );
  });

  it('should evaluate n-ary Nand', () => {
    // NAND is NOT(AND(...))
    expect(box(['Nand', 'True', 'True', 'True'])).toMatchInlineSnapshot(
      `False`
    );
    expect(box(['Nand', 'True', 'True', 'False'])).toMatchInlineSnapshot(
      `True`
    );
    expect(box(['Nand', 'False', 'False', 'False'])).toMatchInlineSnapshot(
      `True`
    );
  });

  it('should evaluate n-ary Nor', () => {
    // NOR is NOT(OR(...))
    expect(box(['Nor', 'False', 'False', 'False'])).toMatchInlineSnapshot(
      `True`
    );
    expect(box(['Nor', 'True', 'False', 'False'])).toMatchInlineSnapshot(
      `False`
    );
    expect(box(['Nor', 'True', 'True', 'True'])).toMatchInlineSnapshot(`False`);
  });

  // Partial evaluation tests
  it('should partially evaluate Xor with symbolic arguments', () => {
    // XOR(True, x) = NOT(x)
    expect(box(['Xor', 'True', 'A'])).toMatchInlineSnapshot(`!A`);
    // XOR(False, x) = x
    expect(box(['Xor', 'False', 'A'])).toMatchInlineSnapshot(`A`);
  });

  it('should cancel repeated Xor operands (a ⊕ a = False)', () => {
    // Uppercase boolean symbols avoid retyping x/y/z used by later
    // arithmetic-sensitive tests in this shared engine.
    // Xor(Xor(A, B), B) → A
    expect(box(['Xor', ['Xor', 'A', 'B'], 'B'])).toMatchInlineSnapshot(`A`);
    // Even multiplicity cancels to False
    expect(box(['Xor', 'A', 'A'])).toMatchInlineSnapshot(`False`);
    // Odd multiplicity leaves one survivor
    expect(box(['Xor', 'A', 'A', 'A'])).toMatchInlineSnapshot(`A`);
    // Distinct operands are preserved
    expect(box(['Xor', 'A', 'B'])).toMatchInlineSnapshot(`Xor(A, B)`);
    // Multiple pairs cancel, distinct survivors remain
    expect(box(['Xor', 'A', 'B', 'B', 'C'])).toMatchInlineSnapshot(`Xor(A, C)`);
    expect(box(['Xor', 'A', 'A', 'B', 'B'])).toMatchInlineSnapshot(`False`);
    // Cancellation composes with a True operand: Xor(True, A, A) = True
    expect(box(['Xor', 'True', 'A', 'A'])).toMatchInlineSnapshot(`True`);
  });
});

describe('Kronecker Delta', () => {
  // CORRECTNESS_FINDINGS.md CR-P1-3: unary KroneckerDelta(n) = δ_{n,0}, so
  // KroneckerDelta(0) = 1 (standard convention; matches Mathematica).
  it('should evaluate Kronecker Delta with one argument', () => {
    expect(box(['KroneckerDelta', 1])).toMatchInlineSnapshot(`0`);
    expect(box(['KroneckerDelta', 0])).toMatchInlineSnapshot(`1`);
    expect(box(['KroneckerDelta', 3])).toMatchInlineSnapshot(`0`);
  });
  it('Kronecker Delta of a free symbol stays symbolic', () => {
    expect(box(['KroneckerDelta', 'x'])).toMatchInlineSnapshot(
      `KroneckerDelta(x)`
    );
  });
  it('should evaluate Kronecker Delta with two arguments', () => {
    expect(box(['KroneckerDelta', 1, 1])).toMatchInlineSnapshot(`1`);
    expect(box(['KroneckerDelta', 1, 2])).toMatchInlineSnapshot(`0`);
  });
  it('should evaluate Kronecker Delta with more than two arguments', () => {
    expect(box(['KroneckerDelta', 5, 5, 5])).toMatchInlineSnapshot(`1`);
    expect(box(['KroneckerDelta', 5, 3, 5])).toMatchInlineSnapshot(`0`);
  });
});

describe('Iverson Bracket', () => {
  it('should evaluate Iverson Bracket', () => {
    expect(box(['Boole', ['Equal', 1, 1]])).toMatchInlineSnapshot(`1`);
    expect(box(['Boole', ['Equal', 1, 2]])).toMatchInlineSnapshot(`0`);
  });
});

describe('Quantifier Evaluation', () => {
  describe('Symbolic Simplification', () => {
    it('should simplify ForAll with constant body', () => {
      expect(box(['ForAll', 'x', 'True'])).toMatchInlineSnapshot(`True`);
      expect(box(['ForAll', 'x', 'False'])).toMatchInlineSnapshot(`False`);
    });

    it('should simplify Exists with constant body', () => {
      expect(box(['Exists', 'x', 'True'])).toMatchInlineSnapshot(`True`);
      expect(box(['Exists', 'x', 'False'])).toMatchInlineSnapshot(`False`);
    });
  });

  describe('Finite Domain Evaluation', () => {
    it('should evaluate ForAll over finite sets', () => {
      // All elements > 0
      expect(
        box(['ForAll', ['Element', 'x', ['Set', 1, 2, 3]], ['Greater', 'x', 0]])
      ).toMatchInlineSnapshot(`True`);

      // Not all elements > 2
      expect(
        box(['ForAll', ['Element', 'x', ['Set', 1, 2, 3]], ['Greater', 'x', 2]])
      ).toMatchInlineSnapshot(`False`);
    });

    it('should evaluate Exists over finite sets', () => {
      // Some element > 2
      expect(
        box(['Exists', ['Element', 'x', ['Set', 1, 2, 3]], ['Greater', 'x', 2]])
      ).toMatchInlineSnapshot(`True`);

      // No element > 5
      expect(
        box(['Exists', ['Element', 'x', ['Set', 1, 2, 3]], ['Greater', 'x', 5]])
      ).toMatchInlineSnapshot(`False`);
    });

    it('should evaluate ExistsUnique over finite sets', () => {
      // Exactly one element = 2
      expect(
        box([
          'ExistsUnique',
          ['Element', 'x', ['Set', 1, 2, 3]],
          ['Equal', 'x', 2],
        ])
      ).toMatchInlineSnapshot(`True`);

      // Multiple elements > 1
      expect(
        box([
          'ExistsUnique',
          ['Element', 'x', ['Set', 1, 2, 3]],
          ['Greater', 'x', 1],
        ])
      ).toMatchInlineSnapshot(`False`);
    });

    it('should evaluate NotForAll and NotExists', () => {
      // Not all elements > 2 (negation of False = True)
      expect(
        box([
          'NotForAll',
          ['Element', 'x', ['Set', 1, 2, 3]],
          ['Greater', 'x', 2],
        ])
      ).toMatchInlineSnapshot(`True`);

      // Not exists element > 5 (negation of False = True)
      expect(
        box([
          'NotExists',
          ['Element', 'x', ['Set', 1, 2, 3]],
          ['Greater', 'x', 5],
        ])
      ).toMatchInlineSnapshot(`True`);
    });

    it('should evaluate over Range domains', () => {
      // All integers from 1 to 5 are > 0
      expect(
        box(['ForAll', ['Element', 'n', ['Range', 1, 5]], ['Greater', 'n', 0]])
      ).toMatchInlineSnapshot(`True`);

      // Some integer from 1 to 5 equals 3
      expect(
        box(['Exists', ['Element', 'n', ['Range', 1, 5]], ['Equal', 'n', 3]])
      ).toMatchInlineSnapshot(`True`);
    });
  });

  describe('Nested Quantifiers', () => {
    it('should evaluate nested ForAll over Cartesian product', () => {
      // All pairs (x,y) from {1,2}×{1,2} satisfy x+y > 0
      expect(
        box([
          'ForAll',
          ['Element', 'x', ['Set', 1, 2]],
          [
            'ForAll',
            ['Element', 'y', ['Set', 1, 2]],
            ['Greater', ['Add', 'x', 'y'], 0],
          ],
        ])
      ).toMatchInlineSnapshot(`True`);

      // Not all pairs satisfy x+y > 3 (1+1=2 fails)
      expect(
        box([
          'ForAll',
          ['Element', 'x', ['Set', 1, 2]],
          [
            'ForAll',
            ['Element', 'y', ['Set', 1, 2]],
            ['Greater', ['Add', 'x', 'y'], 3],
          ],
        ])
      ).toMatchInlineSnapshot(`False`);
    });

    it('should evaluate nested Exists over Cartesian product', () => {
      // Some pair (x,y) satisfies x+y = 4 (2+2)
      expect(
        box([
          'Exists',
          ['Element', 'x', ['Set', 1, 2]],
          [
            'Exists',
            ['Element', 'y', ['Set', 1, 2]],
            ['Equal', ['Add', 'x', 'y'], 4],
          ],
        ])
      ).toMatchInlineSnapshot(`True`);

      // No pair satisfies x+y = 5 (max is 4)
      expect(
        box([
          'Exists',
          ['Element', 'x', ['Set', 1, 2]],
          [
            'Exists',
            ['Element', 'y', ['Set', 1, 2]],
            ['Equal', ['Add', 'x', 'y'], 5],
          ],
        ])
      ).toMatchInlineSnapshot(`False`);
    });

    // CE-1406: a quantifier of the other kind is evaluated for each value of
    // the outer variable, not over the Cartesian product of the domains.
    test.each([
      [
        'ForAll of Exists, y > x',
        [
          'ForAll',
          ['Element', 'x', ['Set', 3]],
          [
            'Exists',
            ['Element', 'y', ['Set', 1, 2, 3, 4]],
            ['Greater', 'y', 'x'],
          ],
        ],
        'True',
      ],
      [
        'ForAll of Exists, y = x',
        [
          'ForAll',
          ['Element', 'x', ['Set', 1, 2]],
          ['Exists', ['Element', 'y', ['Set', 1, 2]], ['Equal', 'y', 'x']],
        ],
        'True',
      ],
      [
        'Exists of ForAll, x > y',
        [
          'Exists',
          ['Element', 'x', ['Set', 1, 2]],
          ['ForAll', ['Element', 'y', ['Set', 1, 2]], ['Greater', 'x', 'y']],
        ],
        'False',
      ],
      [
        'ForAll of ForAll, x >= 1',
        [
          'ForAll',
          ['Element', 'x', ['Set', 1, 2]],
          ['ForAll', ['Element', 'y', ['Set', 1, 2]], ['GreaterEqual', 'x', 1]],
        ],
        'True',
      ],
      [
        'ForAll of ForAll of Exists, x + y = z',
        [
          'ForAll',
          ['Element', 'x', ['Set', 1, 2]],
          [
            'ForAll',
            ['Element', 'y', ['Set', 1, 2]],
            [
              'Exists',
              ['Element', 'z', ['Set', 2, 3, 4]],
              ['Equal', ['Add', 'x', 'y'], 'z'],
            ],
          ],
        ],
        'True',
      ],
      [
        'an inner domain that depends on the outer variable',
        [
          'ForAll',
          ['Element', 'x', ['Set', 2, 3]],
          [
            'Exists',
            ['Element', 'y', ['Range', 1, 'x']],
            ['Equal', ['Add', 'y', 1], 'x'],
          ],
        ],
        'True',
      ],
    ] as [string, MathJsonExpression, string][])(
      '%s',
      async (_label, json, expected) => {
        expect(ce.box(json).evaluate().symbol).toBe(expected);
        expect((await ce.box(json).evaluateAsync()).symbol).toBe(expected);
      }
    );

    it('parses and evaluates a ForAll of an Exists', () => {
      const expr = ce.parse(
        '\\forall x\\in\\{1,2\\}, \\exists y\\in\\{1,2\\}, y=x'
      );
      expect(expr.evaluate().symbol).toBe('True');
    });
  });
});

describe('CNF/DNF Conversion', () => {
  it('should convert to CNF', () => {
    // (A ∧ B) ∨ C → (A ∨ C) ∧ (B ∨ C)
    expect(
      box(['ToCNF', ['Or', ['And', 'A', 'B'], 'C']])
    ).toMatchInlineSnapshot(`(A || C) && (B || C)`);

    // A → B ≡ ¬A ∨ B (already in CNF)
    expect(box(['ToCNF', ['Implies', 'A', 'B']])).toMatchInlineSnapshot(
      `!A || B`
    );

    // ¬(A ∧ B) → ¬A ∨ ¬B (De Morgan)
    expect(box(['ToCNF', ['Not', ['And', 'A', 'B']]])).toMatchInlineSnapshot(
      `!A || !B`
    );
  });

  it('should convert to DNF', () => {
    // (A ∨ B) ∧ C → (A ∧ C) ∨ (B ∧ C)
    expect(
      box(['ToDNF', ['And', ['Or', 'A', 'B'], 'C']])
    ).toMatchInlineSnapshot(`A && C || B && C`);

    // ¬(A ∨ B) → ¬A ∧ ¬B (De Morgan)
    expect(box(['ToDNF', ['Not', ['Or', 'A', 'B']]])).toMatchInlineSnapshot(
      `!A && !B`
    );
  });

  it('should handle Equivalent', () => {
    // A ↔ B ≡ (¬A ∨ B) ∧ (¬B ∨ A) - order may vary
    expect(box(['ToCNF', ['Equivalent', 'A', 'B']])).toMatchInlineSnapshot(
      `(!A || B) && (!B || A)`
    );
  });

  it('should handle Xor', () => {
    // A ⊕ B ≡ (A ∨ B) ∧ (¬A ∨ ¬B) in CNF
    expect(box(['ToCNF', ['Xor', 'A', 'B']])).toMatchInlineSnapshot(
      `(A || B) && (!A || !B)`
    );

    // A ⊕ B ≡ (A ∧ ¬B) ∨ (¬A ∧ B) in DNF
    expect(box(['ToDNF', ['Xor', 'A', 'B']])).toMatchInlineSnapshot(
      `!B && A || !A && B`
    );
  });

  it('should simplify constant expressions', () => {
    expect(box(['ToCNF', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['ToCNF', 'False'])).toMatchInlineSnapshot(`False`);
    expect(box(['ToDNF', 'True'])).toMatchInlineSnapshot(`True`);
    expect(box(['ToDNF', 'False'])).toMatchInlineSnapshot(`False`);
  });

  it('should handle Nand', () => {
    // NAND(A, B) ≡ ¬(A ∧ B) ≡ ¬A ∨ ¬B in CNF
    expect(box(['ToCNF', ['Nand', 'A', 'B']])).toMatchInlineSnapshot(
      `!A || !B`
    );
    // In DNF it's the same (already in DNF form)
    expect(box(['ToDNF', ['Nand', 'A', 'B']])).toMatchInlineSnapshot(
      `!A || !B`
    );
  });

  it('should handle Nor', () => {
    // NOR(A, B) ≡ ¬(A ∨ B) ≡ ¬A ∧ ¬B in CNF
    expect(box(['ToCNF', ['Nor', 'A', 'B']])).toMatchInlineSnapshot(`!A && !B`);
    // In DNF it's the same (already in DNF form)
    expect(box(['ToDNF', ['Nor', 'A', 'B']])).toMatchInlineSnapshot(`!A && !B`);
  });

  it('should handle n-ary operators in CNF/DNF', () => {
    // n-ary XOR - order of clauses may vary (AND is commutative)
    expect(box(['ToCNF', ['Xor', 'A', 'B', 'C']])).toMatchInlineSnapshot(
      `(A || B || C) && (!A || !B || C) && (!B || A || !C) && (!A || B || !C)`
    );
    // n-ary NAND
    expect(box(['ToCNF', ['Nand', 'A', 'B', 'C']])).toMatchInlineSnapshot(
      `!A || !B || !C`
    );
    // n-ary NOR
    expect(box(['ToCNF', ['Nor', 'A', 'B', 'C']])).toMatchInlineSnapshot(
      `!A && !B && !C`
    );
  });
});

describe('Satisfiability and Tautology', () => {
  it('should check satisfiability of simple expressions', () => {
    // True is satisfiable
    expect(box(['IsSatisfiable', 'True'])).toMatchInlineSnapshot(`True`);
    // False is not satisfiable
    expect(box(['IsSatisfiable', 'False'])).toMatchInlineSnapshot(`False`);
    // A single variable is satisfiable (can be True)
    expect(box(['IsSatisfiable', 'A'])).toMatchInlineSnapshot(`True`);
    // A AND NOT(A) is not satisfiable (contradiction)
    expect(
      box(['IsSatisfiable', ['And', 'A', ['Not', 'A']]])
    ).toMatchInlineSnapshot(`False`);
    // A OR NOT(A) is satisfiable (tautology)
    expect(
      box(['IsSatisfiable', ['Or', 'A', ['Not', 'A']]])
    ).toMatchInlineSnapshot(`True`);
  });

  it('should check satisfiability of complex expressions', () => {
    // (A AND B) is satisfiable
    expect(box(['IsSatisfiable', ['And', 'A', 'B']])).toMatchInlineSnapshot(
      `True`
    );
    // (A AND B AND NOT(A)) is not satisfiable
    expect(
      box(['IsSatisfiable', ['And', 'A', 'B', ['Not', 'A']]])
    ).toMatchInlineSnapshot(`False`);
  });

  it('should check if expressions are tautologies', () => {
    // True is a tautology
    expect(box(['IsTautology', 'True'])).toMatchInlineSnapshot(`True`);
    // False is not a tautology
    expect(box(['IsTautology', 'False'])).toMatchInlineSnapshot(`False`);
    // A single variable is not a tautology
    expect(box(['IsTautology', 'A'])).toMatchInlineSnapshot(`False`);
    // A OR NOT(A) is a tautology (law of excluded middle)
    expect(
      box(['IsTautology', ['Or', 'A', ['Not', 'A']]])
    ).toMatchInlineSnapshot(`True`);
    // A AND NOT(A) is not a tautology
    expect(
      box(['IsTautology', ['And', 'A', ['Not', 'A']]])
    ).toMatchInlineSnapshot(`False`);
  });

  it('should verify logical laws', () => {
    // Double negation: NOT(NOT(A)) ↔ A
    expect(
      box(['IsTautology', ['Equivalent', ['Not', ['Not', 'A']], 'A']])
    ).toMatchInlineSnapshot(`True`);
    // De Morgan: NOT(A AND B) ↔ (NOT(A) OR NOT(B))
    expect(
      box([
        'IsTautology',
        [
          'Equivalent',
          ['Not', ['And', 'A', 'B']],
          ['Or', ['Not', 'A'], ['Not', 'B']],
        ],
      ])
    ).toMatchInlineSnapshot(`True`);
    // Modus Ponens: ((A → B) AND A) → B
    expect(
      box([
        'IsTautology',
        ['Implies', ['And', ['Implies', 'A', 'B'], 'A'], 'B'],
      ])
    ).toMatchInlineSnapshot(`True`);
  });
});

describe('Logic Simplification Rules', () => {
  function simplify(expr: any) {
    return ce.expr(expr).simplify().toString();
  }

  describe('Absorption', () => {
    it('should simplify A ∧ (A ∨ B) → A', () => {
      expect(simplify(['And', 'A', ['Or', 'A', 'B']])).toMatchInlineSnapshot(
        `A`
      );
    });

    it('should simplify A ∨ (A ∧ B) → A', () => {
      expect(simplify(['Or', 'A', ['And', 'A', 'B']])).toMatchInlineSnapshot(
        `A`
      );
    });

    it('should simplify (A ∨ B) ∧ A → A', () => {
      expect(simplify(['And', ['Or', 'A', 'B'], 'A'])).toMatchInlineSnapshot(
        `A`
      );
    });

    it('should simplify (A ∧ B) ∨ A → A', () => {
      expect(simplify(['Or', ['And', 'A', 'B'], 'A'])).toMatchInlineSnapshot(
        `A`
      );
    });

    it('should simplify complex absorption A ∧ B ∧ (A ∨ C) → A ∧ B', () => {
      expect(
        simplify(['And', 'A', 'B', ['Or', 'A', 'C']])
      ).toMatchInlineSnapshot(`A && B`);
    });

    it('should simplify complex absorption A ∨ B ∨ (A ∧ C) → A ∨ B', () => {
      expect(
        simplify(['Or', 'A', 'B', ['And', 'A', 'C']])
      ).toMatchInlineSnapshot(`A || B`);
    });
  });

  describe('Idempotence', () => {
    it('should simplify A ∧ A → A', () => {
      expect(simplify(['And', 'A', 'A'])).toMatchInlineSnapshot(`A`);
    });

    it('should simplify A ∨ A → A', () => {
      expect(simplify(['Or', 'A', 'A'])).toMatchInlineSnapshot(`A`);
    });

    it('should simplify A ∧ A ∧ A → A', () => {
      expect(simplify(['And', 'A', 'A', 'A'])).toMatchInlineSnapshot(`A`);
    });
  });

  describe('Complementation', () => {
    it('should simplify A ∧ ¬A → False', () => {
      expect(simplify(['And', 'A', ['Not', 'A']])).toMatchInlineSnapshot(
        `False`
      );
    });

    it('should simplify A ∨ ¬A → True', () => {
      expect(simplify(['Or', 'A', ['Not', 'A']])).toMatchInlineSnapshot(`True`);
    });
  });

  describe('Identity', () => {
    it('should simplify A ∧ True → A', () => {
      expect(simplify(['And', 'A', 'True'])).toMatchInlineSnapshot(`A`);
    });

    it('should simplify A ∨ False → A', () => {
      expect(simplify(['Or', 'A', 'False'])).toMatchInlineSnapshot(`A`);
    });
  });

  describe('Domination', () => {
    it('should simplify A ∧ False → False', () => {
      expect(simplify(['And', 'A', 'False'])).toMatchInlineSnapshot(`False`);
    });

    it('should simplify A ∨ True → True', () => {
      expect(simplify(['Or', 'A', 'True'])).toMatchInlineSnapshot(`True`);
    });
  });

  describe('Double Negation', () => {
    it('should simplify ¬¬A → A', () => {
      expect(simplify(['Not', ['Not', 'A']])).toMatchInlineSnapshot(`A`);
    });

    it('should simplify ¬¬¬A → ¬A', () => {
      expect(simplify(['Not', ['Not', ['Not', 'A']]])).toMatchInlineSnapshot(
        `!A`
      );
    });
  });
});

describe('Truth Table Generation', () => {
  it('should generate truth table for simple expressions', () => {
    const result = ce.expr(['TruthTable', 'A']).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[["A","Result"],[False,False],[True,True]]`
    );
  });

  it('should generate truth table for And', () => {
    const result = ce.expr(['TruthTable', ['And', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[["A","B","Result"],[False,False,False],[False,True,False],[True,False,False],[True,True,True]]`
    );
  });

  it('should generate truth table for Or', () => {
    const result = ce.expr(['TruthTable', ['Or', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[["A","B","Result"],[False,False,False],[False,True,True],[True,False,True],[True,True,True]]`
    );
  });

  it('should generate truth table for Xor', () => {
    const result = ce.expr(['TruthTable', ['Xor', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[["A","B","Result"],[False,False,False],[False,True,True],[True,False,True],[True,True,False]]`
    );
  });

  it('should generate truth table for Implies', () => {
    const result = ce.expr(['TruthTable', ['Implies', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(
      `[["A","B","Result"],[False,False,True],[False,True,True],[True,False,False],[True,True,True]]`
    );
  });
});

describe('Prime Implicants and Minimal Forms', () => {
  it('should find prime implicants for simple expressions', () => {
    // A AND B has one prime implicant: A ∧ B
    const result = ce.expr(['PrimeImplicants', ['And', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[A && B]`);
  });

  it('should find prime implicants for OR', () => {
    // A OR B has two prime implicants: A and B
    const result = ce.expr(['PrimeImplicants', ['Or', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[B,A]`);
  });

  it('should find prime implicants that simplify', () => {
    // AB ∨ A¬B = A (combining two minterms into one prime implicant)
    const result = ce
      .expr([
        'PrimeImplicants',
        ['Or', ['And', 'A', 'B'], ['And', 'A', ['Not', 'B']]],
      ])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[A]`);
  });

  it('should find prime implicants for tautology', () => {
    // A ∨ ¬A is True, so the only prime implicant is True
    const result = ce
      .expr(['PrimeImplicants', ['Or', 'A', ['Not', 'A']]])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[True]`);
  });

  it('should find prime implicants for contradiction', () => {
    // A ∧ ¬A is False, so there are no prime implicants
    const result = ce
      .expr(['PrimeImplicants', ['And', 'A', ['Not', 'A']]])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[]`);
  });

  it('should find prime implicates for simple expressions', () => {
    // A AND B: the prime implicates are A and B (clauses that must be true)
    const result = ce.expr(['PrimeImplicates', ['And', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[A,B]`);
  });

  it('should find prime implicates for OR', () => {
    // A OR B has one prime implicate: A ∨ B
    const result = ce.expr(['PrimeImplicates', ['Or', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[A || B]`);
  });

  it('should compute minimal DNF', () => {
    // AB ∨ A¬B ∨ ¬AB simplifies to A ∨ B
    // (covers minterms 01, 10, 11 = A∨B)
    const result = ce
      .expr([
        'MinimalDNF',
        [
          'Or',
          ['And', 'A', 'B'],
          ['And', 'A', ['Not', 'B']],
          ['And', ['Not', 'A'], 'B'],
        ],
      ])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`B || A`);
  });

  it('should compute minimal DNF for simple AND', () => {
    // A ∧ B is already minimal
    const result = ce.expr(['MinimalDNF', ['And', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`A && B`);
  });

  it('should compute minimal DNF for tautology', () => {
    const result = ce
      .expr(['MinimalDNF', ['Or', 'A', ['Not', 'A']]])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`True`);
  });

  it('should compute minimal DNF for contradiction', () => {
    const result = ce
      .expr(['MinimalDNF', ['And', 'A', ['Not', 'A']]])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`False`);
  });

  it('should compute minimal CNF', () => {
    // (A ∨ B) ∧ (A ∨ ¬B) simplifies to A
    const result = ce
      .expr([
        'MinimalCNF',
        ['And', ['Or', 'A', 'B'], ['Or', 'A', ['Not', 'B']]],
      ])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`A`);
  });

  it('should compute minimal CNF for simple OR', () => {
    // A ∨ B is already a single clause
    const result = ce.expr(['MinimalCNF', ['Or', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`A || B`);
  });

  it('should compute minimal CNF for tautology', () => {
    const result = ce
      .expr(['MinimalCNF', ['Or', 'A', ['Not', 'A']]])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`True`);
  });

  it('should compute minimal CNF for contradiction', () => {
    const result = ce
      .expr(['MinimalCNF', ['And', 'A', ['Not', 'A']]])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`False`);
  });

  it('should handle three variables', () => {
    // (A ∧ B ∧ C) ∨ (A ∧ B ∧ ¬C) = A ∧ B
    const result = ce
      .expr([
        'MinimalDNF',
        ['Or', ['And', 'A', 'B', 'C'], ['And', 'A', 'B', ['Not', 'C']]],
      ])
      .evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`A && B`);
  });

  it('should find prime implicants for XOR', () => {
    // A XOR B = (A ∧ ¬B) ∨ (¬A ∧ B) - two prime implicants
    const result = ce.expr(['PrimeImplicants', ['Xor', 'A', 'B']]).evaluate();
    expect(result.toString()).toMatchInlineSnapshot(`[!A && B,A && !B]`);
  });

  // CE-1859: the truth table of the formula is computed for all its rows at
  // once (`truthTableBits()`), and a round of the Quine-McCluskey algorithm
  // finds the terms that combine by a key, not by a comparison of each pair.
  describe('the truth table and the terms of a large formula (CE-1859)', () => {
    type Json = MathJsonExpression;
    const NAMES = Array.from(
      { length: 12 },
      (_, i) => `Q${String.fromCharCode(65 + i)}`
    );

    /** A repeatable sequence of numbers in [0, 1). */
    const sequence = (seed: number) => () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };

    /** The value of a formula for an assignment, by the definition of each
     * connective. */
    function truth(expr: Json, env: Record<string, boolean>): boolean {
      if (typeof expr === 'string') {
        if (expr === 'True') return true;
        if (expr === 'False') return false;
        return env[expr];
      }
      const [head, ...ops] = expr as [string, ...Json[]];
      const values = ops.map((x) => truth(x, env));
      if (head === 'Not') return !values[0];
      if (head === 'And') return values.every(Boolean);
      if (head === 'Or') return values.some(Boolean);
      if (head === 'Nand') return !values.every(Boolean);
      if (head === 'Nor') return !values.some(Boolean);
      if (head === 'Xor') return values.filter(Boolean).length % 2 === 1;
      if (head === 'Implies') return !values[0] || values[1];
      if (head === 'Equivalent') return values[0] === values[1];
      throw new Error(`unexpected ${JSON.stringify(expr)}`);
    }

    function assignments(names: string[]): Record<string, boolean>[] {
      const result: Record<string, boolean>[] = [];
      for (let i = 0; i < 1 << names.length; i++)
        result.push(
          Object.fromEntries(names.map((v, k) => [v, ((i >> k) & 1) === 1]))
        );
      return result;
    }

    it('reads each connective as the interpreter evaluates it', () => {
      // This pins the reference `truth()` of the tests below to the
      // interpreter, one connective at a time.
      const formulas: Json[] = [
        ['Xor', 'QA', 'QB', 'QC'],
        ['Nand', 'QA', 'QB', 'QC'],
        ['Nor', 'QA', 'QB', 'QC'],
        ['Implies', 'QA', 'QB'],
        ['Equivalent', 'QA', 'QB'],
      ];
      for (const formula of formulas)
        for (const env of assignments(['QA', 'QB', 'QC'])) {
          const value = ce
            .expr(formula)
            .subs(
              Object.fromEntries(
                Object.entries(env).map(([k, v]) => [k, v ? 'True' : 'False'])
              )
            )
            .evaluate();
          expect(value.json).toBe(truth(formula, env) ? 'True' : 'False');
        }
    });

    it('gives forms that have the value of the formula in every row', () => {
      const random = sequence(1859);
      const pick = <T>(xs: T[]): T => xs[Math.floor(random() * xs.length)];
      const formula = (names: string[], depth: number): Json => {
        const r = random();
        if (depth === 0 || r < 0.25)
          return random() < 0.06 ? pick(['True', 'False']) : pick(names);
        if (r < 0.4) return ['Not', formula(names, depth - 1)];
        if (r < 0.6)
          return [
            pick(['Implies', 'Equivalent']),
            formula(names, depth - 1),
            formula(names, depth - 1),
          ];
        return [
          pick(['And', 'Or', 'Xor', 'Nand', 'Nor']),
          ...Array.from({ length: 1 + Math.floor(random() * 4) }, () =>
            formula(names, depth - 1)
          ),
        ];
      };
      // With 5 variables the table has 32 rows, one element of the bit set;
      // with 6 and 7 variables it has two and four elements.
      for (let n = 0; n < 60; n++) {
        const names = NAMES.slice(0, 2 + (n % 6));
        const expr = formula(names, 2 + (n % 4));
        const dnf = ce.expr(['MinimalDNF', expr]).evaluate().json;
        const cnf = ce.expr(['MinimalCNF', expr]).evaluate().json;
        for (const env of assignments(names)) {
          expect(truth(dnf, env)).toBe(truth(expr, env));
          expect(truth(cnf, env)).toBe(truth(expr, env));
        }
      }
    });

    it('keeps the order of the terms', () => {
      // The disjunctive normal form of a truth table of 5 variables, which
      // takes several rounds of the algorithm. The order of the prime
      // implicants and the terms of the cover are part of the result: the
      // order comes from the order in which the terms of a round combine.
      const random = sequence(5);
      const names = NAMES.slice(0, 5);
      const table: Json = [
        'Or',
        ...assignments(names)
          .filter(() => random() < 0.5)
          .map((env): Json => [
            'And',
            ...names.map((v): Json => (env[v] ? v : ['Not', v])),
          ]),
      ];
      // `a` is the variable `QA` and `A` is `Not(QA)`; the literals of a
      // term are written together and the terms are separated by a space.
      const operands = (expr: Json): Json[] =>
        Array.isArray(expr) && expr[0] !== 'Not'
          ? (expr.slice(1) as Json[])
          : [expr];
      const literal = (expr: Json): string =>
        typeof expr === 'string'
          ? expr[1].toLowerCase()
          : ((expr as Json[])[1] as string)[1];
      const compact = (op: string): string =>
        operands(ce.expr([op, table]).evaluate().json)
          .map((term) => operands(term).map(literal).join(''))
          .join(' ');
      expect(compact('PrimeImplicants')).toBe(
        'bcDE ACe ADe BDe ACd CdE aBD aBE aCE aDE Abe Abd bCd Abc'
      );
      expect(compact('PrimeImplicates')).toBe(
        'abde acde abCe abCD bCDE AbDE ABdE ACDE ABCE ABCD'
      );
      expect(compact('MinimalDNF')).toBe('aBE bCd ADe Abc BDe ACd aDE');
      expect(compact('MinimalCNF')).toBe('acde AbDE ABdE ABCD abCe abCD');
    });

    it('stops when the step budget of the caller is spent', () => {
      // A disjunction of 12 variables has about 500,000 terms.
      const expr = ce.expr(['PrimeImplicants', ['Or', ...NAMES]]);
      expect(() =>
        ce.withStepBudget({ steps: 10 }, () => expr.evaluate())
      ).toThrow('Step budget exhausted');
    });

    it('gives the prime implicants of a disjunction of 12 variables', () => {
      // This formula has many terms in each round of the algorithm: each
      // product of literals that has at least one positive literal.
      const result = ce.expr(['PrimeImplicants', ['Or', ...NAMES]]).evaluate();
      expect((result.json as string[]).slice(1).sort()).toEqual(NAMES);
      expect(ce.expr(['MinimalDNF', ['Or', ...NAMES]]).evaluate().json).toEqual(
        ['Or', ...[...NAMES].reverse()]
      );
    });

    it('gives the prime implicates of a conjunction of 12 variables', () => {
      const result = ce.expr(['PrimeImplicates', ['And', ...NAMES]]).evaluate();
      expect((result.json as string[]).slice(1).sort()).toEqual(NAMES);
      expect(
        ce.expr(['MinimalCNF', ['And', ...NAMES]]).evaluate().json
      ).toEqual(['And', ...NAMES]);
    });

    it('does not evaluate the formula again for each row', () => {
      // The disjunctive normal form of a truth table of 8 variables.
      const random = sequence(8);
      const names = NAMES.slice(0, 8);
      const table: Json = [
        'Or',
        ...assignments(names)
          .filter(() => random() < 0.5)
          .map((env): Json => [
            'And',
            ...names.map((v): Json => (env[v] ? v : ['Not', v])),
          ]),
      ];
      // A step is one cancellation check of the engine, so the count does
      // not depend on the machine. An evaluation of the formula for each of
      // the 256 rows spends more steps than this limit; the bit-set table
      // spends one step for some hundred nodes of the formula.
      const BUDGET = 1_000_000;
      const steps = (expr: Json): number => {
        const boxed = ce.expr(expr);
        return ce.withStepBudget({ steps: BUDGET }, () => {
          boxed.evaluate();
          return BUDGET - ce.stepsLeft!;
        });
      };
      const operand = steps(table);
      for (const op of [
        'MinimalDNF',
        'MinimalCNF',
        'PrimeImplicants',
        'PrimeImplicates',
        'TruthTable',
      ])
        expect(steps([op, table]) - operand).toBeLessThan(20);
    });

    // CE-2215: `IsSatisfiable`, `IsTautology` and `TruthTable` read the
    // bit-set table too. The first two compute it in blocks of 2^15 rows
    // (`hasTruthTableRow()`), so a formula of more than 15 variables has
    // more than one block.
    describe('IsSatisfiable, IsTautology and TruthTable (CE-2215)', () => {
      const MANY = Array.from(
        { length: 20 },
        (_, i) => `Q${String.fromCharCode(65 + i)}`
      );

      /** De Morgan's law for the variables `names`, which is always true. */
      const deMorgan = (names: string[]): Json => [
        'Equivalent',
        ['Not', ['And', ...names]],
        ['Or', ...names.map((v): Json => ['Not', v])],
      ];

      /** The conjunction that is true in the row `row` only. The first
       * variable is the most significant bit of the row number. */
      const rowOnly = (names: string[], row: number): Json => [
        'And',
        ...names.map((v, j): Json =>
          (row >> (names.length - 1 - j)) & 1 ? v : ['Not', v]
        ),
      ];

      const evaluate = (expr: Json): Json => ce.expr(expr).evaluate().json;

      it('decides a formula of 20 variables without an evaluation for each row', () => {
        // A step is one cancellation check of the engine, so the count
        // does not depend on the machine. An evaluation of the formula for
        // each row spends about one step for 50 rows, so it spends 100
        // steps in the first 10,000 of the 1,048,576 rows. The bit-set
        // table spends 3 steps.
        const law = deMorgan(MANY);
        const within = (expr: Json): Json => {
          const boxed = ce.expr(expr);
          return ce.withStepBudget({ steps: 100 }, () => boxed.evaluate().json);
        };
        expect(within(['IsTautology', law])).toBe('True');
        expect(within(['IsSatisfiable', ['Not', law]])).toBe('False');
        expect(within(['IsSatisfiable', law])).toBe('True');
        expect(within(['IsTautology', ['Not', law]])).toBe('False');
      });

      it('finds the one row that decides, in each block of the table', () => {
        // 17 variables: 4 blocks of 2^15 rows. The rows are the first and
        // the last of the table, the last and the first of two blocks that
        // follow each other, and a row inside each of the two other blocks.
        const names = MANY.slice(0, 17);
        const rows = [
          0,
          2 ** 15 - 1,
          2 ** 15,
          2 * 2 ** 15 + 4097,
          3 * 2 ** 15 + 31,
          2 ** 17 - 1,
        ];
        for (const row of rows) {
          const one = ce.expr(rowOnly(names, row));
          expect(hasTruthTableRow(one, names, true)).toBe(true);
          expect(hasTruthTableRow(one, names, false)).toBe(true);
          // No assignment other than the one of `row` makes it true.
          const table = truthTableBits(one, names)!;
          expect(table.findIndex((word) => word !== 0)).toBe(row >>> 5);
          expect(Array.from(table.filter((word) => word !== 0))).toEqual([
            2 ** (row & 31),
          ]);

          expect(evaluate(['IsSatisfiable', rowOnly(names, row)])).toBe('True');
          expect(evaluate(['IsTautology', ['Not', rowOnly(names, row)]])).toBe(
            'False'
          );
        }
        expect(evaluate(['IsTautology', deMorgan(names)])).toBe('True');
        expect(evaluate(['IsSatisfiable', ['Not', deMorgan(names)]])).toBe(
          'False'
        );
      });

      it('finds no row in a table where the formula has one value', () => {
        // `ce.expr()` does not evaluate, so these formulas keep their
        // connectives. The tables of 1 and 3 variables use a part of one
        // element of the bit set, and the table of 17 variables has 4 blocks.
        for (const count of [1, 3, 5, 6, 15, 16, 17]) {
          const names = MANY.slice(0, count);
          const some = rowOnly(names, 2 ** count - 2);
          const never = ce.expr(['Xor', some, some]);
          const always = ce.expr(['Equivalent', some, some]);
          expect(hasTruthTableRow(never, names, true)).toBe(false);
          expect(hasTruthTableRow(never, names, false)).toBe(true);
          expect(hasTruthTableRow(always, names, false)).toBe(false);
          expect(hasTruthTableRow(always, names, true)).toBe(true);
        }
        expect(hasTruthTableRow(ce.expr('True'), [], true)).toBe(true);
        expect(hasTruthTableRow(ce.expr('True'), [], false)).toBe(false);
        expect(hasTruthTableRow(ce.expr('False'), [], true)).toBe(false);
      });

      it('agrees with the whole table for formulas of 16 to 18 variables', () => {
        const random = sequence(2215);
        const pick = <T>(xs: T[]): T => xs[Math.floor(random() * xs.length)];
        const formula = (names: string[], depth: number): Json => {
          if (depth === 0) return pick(names);
          const r = random();
          if (r < 0.2) return ['Not', formula(names, depth - 1)];
          if (r < 0.4)
            return [
              pick(['Implies', 'Equivalent']),
              formula(names, depth - 1),
              formula(names, depth - 1),
            ];
          // A conjunction or a disjunction of many operands has few rows,
          // or few rows that it does not have.
          return [
            pick(['And', 'Or', 'Nand', 'Nor', 'Xor']),
            ...Array.from({ length: 2 + Math.floor(random() * 12) }, () =>
              formula(names, depth - 1)
            ),
          ];
        };
        let withoutTrueRow = 0;
        let withoutFalseRow = 0;
        for (let n = 0; n < 40; n++) {
          const names = MANY.slice(0, 16 + (n % 3));
          // Every other formula is a conjunction with the negation of one
          // of its operands, or the negation of such a conjunction, so that
          // some formulas have no true row and some have no false row.
          const part = formula(names, 2);
          const expr: Json =
            n % 4 === 1
              ? ['And', part, formula(names, 1), ['Not', part]]
              : n % 4 === 3
                ? ['Nand', part, formula(names, 1), ['Not', part]]
                : part;
          const boxed = ce.expr(expr);
          const table = truthTableBits(boxed, names)!;
          const hasTrue = table.some((word) => word !== 0);
          const hasFalse = table.some((word) => word !== -1 >>> 0);
          expect(hasTruthTableRow(boxed, names, true)).toBe(hasTrue);
          expect(hasTruthTableRow(boxed, names, false)).toBe(hasFalse);
          if (!hasTrue) withoutTrueRow += 1;
          if (!hasFalse) withoutFalseRow += 1;
        }
        // The formulas hold both cases where every block is computed.
        expect(withoutTrueRow).toBeGreaterThanOrEqual(10);
        expect(withoutFalseRow).toBeGreaterThanOrEqual(10);
      });

      it('gives the rows of a truth table of 6 and 7 variables', () => {
        // 64 and 128 rows: two and four elements of the bit set.
        const random = sequence(64);
        for (const count of [6, 7]) {
          const names = MANY.slice(0, count);
          const expr: Json = [
            'Xor',
            ['And', names[0], ['Not', names[count - 1]]],
            ['Implies', names[1], ['Nor', names[2], names[3]]],
            [
              'Or',
              ...Array.from({ length: 6 }, (_, k) =>
                rowOnly(names, (k * 37 + Math.floor(random() * 8)) % 2 ** count)
              ),
            ],
          ];
          const result = evaluate(['TruthTable', expr]) as Json[];
          expect(result[0]).toBe('List');
          expect(result[1]).toEqual([
            'List',
            ...names.map((v) => `'${v}'`),
            "'Result'",
          ]);
          expect(result.length).toBe(2 + 2 ** count);
          for (let i = 0; i < 2 ** count; i++) {
            const values = names.map(
              (_, j) => ((i >> (count - 1 - j)) & 1) === 1
            );
            const env = Object.fromEntries(names.map((v, j) => [v, values[j]]));
            expect(result[2 + i]).toEqual([
              'List',
              ...values.map((x) => (x ? 'True' : 'False')),
              truth(expr, env) ? 'True' : 'False',
            ]);
          }
        }
      });

      it('gives a truth table of 10 variables, and none of 11', () => {
        const ten = MANY.slice(0, 10);
        const result = evaluate(['TruthTable', deMorgan(ten)]) as Json[];
        expect(result.length).toBe(2 + 1024);
        expect(
          result.slice(2).every((row) => (row as Json[])[11] === 'True')
        ).toBe(true);
        const eleven = deMorgan(MANY.slice(0, 11));
        expect((evaluate(['TruthTable', eleven]) as Json[])[0]).toBe(
          'TruthTable'
        );
      });

      it('stays unevaluated for more than 20 variables', () => {
        const names = [...MANY, 'QU'];
        expect((evaluate(['IsTautology', deMorgan(names)]) as Json[])[0]).toBe(
          'IsTautology'
        );
        expect(
          (evaluate(['IsSatisfiable', ['And', ...names]]) as Json[])[0]
        ).toBe('IsSatisfiable');
      });
    });

    it('numbers the rows of the table with the first variable as the most significant bit', () => {
      const rows = (expr: Json, names: string[]): number[] | undefined => {
        const table = truthTableBits(ce.expr(expr), names);
        if (table === undefined) return undefined;
        const result: number[] = [];
        for (let i = 0; i < 1 << names.length; i++)
          if ((table[i >>> 5] >>> (i & 31)) & 1) result.push(i);
        return result;
      };
      expect(rows(['And', 'QA', ['Not', 'QB']], ['QA', 'QB'])).toEqual([2]);
      expect(rows(['Implies', 'QA', 'QB'], ['QA', 'QB'])).toEqual([0, 1, 3]);
      // A table of 64 rows, in two elements of the bit set.
      const six = NAMES.slice(0, 6);
      expect(rows(['And', ...six], six)).toEqual([63]);
      expect(rows(['Nor', ...six], six)).toEqual([0]);
      expect(rows(['And', 'QA', ['Not', 'QF']], six)).toEqual(
        Array.from({ length: 16 }, (_, k) => 32 + 2 * k)
      );
    });

    it('has no table for an expression that is not a formula of the variables', () => {
      expect(truthTableBits(ce.expr(['And', 'QA', 'QB']), ['QA'])).toBe(
        undefined
      );
      expect(
        truthTableBits(ce.expr(['And', 'QA', ['Greater', 'x', 0]]), ['QA'])
      ).toBe(undefined);
    });
  });
});

// REVIEW.md B19: KroneckerDelta/Boole mapped *undetermined* comparisons to 0;
// they must stay symbolic when equality/truth cannot be decided.
describe('KroneckerDelta / Boole stay symbolic when undetermined (REVIEW.md B19)', () => {
  it('KroneckerDelta of free symbols is symbolic', () => {
    expect(box(['KroneckerDelta', 'x', 'y'])).toMatchInlineSnapshot(
      `KroneckerDelta(x, y)`
    );
    expect(box(['KroneckerDelta', 'x', 'y', 'z'])).toMatchInlineSnapshot(
      `KroneckerDelta(x, y, z)`
    );
  });
  it('KroneckerDelta still resolves decidable cases', () => {
    expect(box(['KroneckerDelta', 'x', 'x'])).toBe('1');
    expect(box(['KroneckerDelta', 'x', ['Add', 'x', 1]])).toBe('0');
    expect(box(['KroneckerDelta', 2, 2])).toBe('1');
    expect(box(['KroneckerDelta', 2, 3])).toBe('0');
  });
  it('Boole of an undetermined predicate is symbolic', () => {
    expect(box(['Boole', ['Greater', 'x', 3]])).toMatchInlineSnapshot(
      `Boole(3 < x)`
    );
    expect(box(['Boole', 'True'])).toBe('1');
    expect(box(['Boole', 'False'])).toBe('0');
  });
});

describe('And/Or are SHORT-CIRCUIT forms (fixed 2026-08-15)', () => {
  // `And`/`Or` evaluate their operands left to right, in the order written,
  // and stop at the first operand that decides the result. Before this they
  // were declared eager and commutative: every operand was evaluated, and
  // canonicalization SORTED them, so `Or(F(), G())` could run `G` first.
  // Each witness below is a function that logs its own name when it runs, so
  // `calls` spells out which operands ran and in what order.
  const { ComputeEngine } = require('../../../src/compute-engine');
  const sc = new ComputeEngine();
  let calls: string[] = [];
  sc.declare('scT', {
    signature: '() -> boolean',
    evaluate: () => {
      calls.push('T');
      return sc.True;
    },
  });
  sc.declare('scF', {
    signature: '() -> boolean',
    evaluate: () => {
      calls.push('F');
      return sc.False;
    },
  });
  const run = (json: any): any => {
    calls = [];
    return sc.expr(json).evaluate().json;
  };

  it('operands are NOT reordered at canonicalization', () => {
    expect(sc.expr(['And', 'q', 'p', 'a']).json).toEqual([
      'And',
      'q',
      'p',
      'a',
    ]);
    expect(sc.expr(['Or', 'q', 'p']).json).toEqual(['Or', 'q', 'p']);
    // Nested same-operator operands are still flattened, in written order.
    expect(sc.expr(['And', ['And', 'b', 'a'], 'c']).json).toEqual([
      'And',
      'b',
      'a',
      'c',
    ]);
    // Every operator that short-circuits keeps its written order, for the
    // same reason: the `commutative` flag sorts the operands, and the
    // short-circuit is defined over the order as written.
    expect(sc.expr(['Nand', 'q', 'p']).json).toEqual(['Nand', 'q', 'p']);
    expect(sc.expr(['Nor', 'q', 'p']).json).toEqual(['Nor', 'q', 'p']);
    // `Xor` cannot short-circuit — every operand affects the result — so it
    // keeps the flag and still sorts. This is the contrast that makes the
    // rule above a consequence of short-circuiting rather than a blanket
    // change to the logical operators.
    expect(sc.expr(['Xor', 'q', 'p']).json).toEqual(['Xor', 'p', 'q']);
  });

  it('And stops at the first False; the rest never runs', () => {
    expect(run(['And', 'False', ['scT']])).toBe('False');
    expect(calls).toEqual([]);
    expect(run(['And', ['scF'], ['scT']])).toBe('False');
    expect(calls).toEqual(['F']);
    expect(run(['And', ['scT'], ['scF'], ['scT']])).toBe('False');
    expect(calls).toEqual(['T', 'F']);
    // No decider: every operand runs, left to right.
    expect(run(['And', ['scT'], ['scT']])).toBe('True');
    expect(calls).toEqual(['T', 'T']);
  });

  it('Or stops at the first True; the rest never runs', () => {
    expect(run(['Or', 'True', ['scF']])).toBe('True');
    expect(calls).toEqual([]);
    expect(run(['Or', ['scT'], ['scF']])).toBe('True');
    expect(calls).toEqual(['T']);
    expect(run(['Or', ['scF'], ['scT'], ['scF']])).toBe('True');
    expect(calls).toEqual(['F', 'T']);
    expect(run(['Or', ['scF'], ['scF']])).toBe('False');
    expect(calls).toEqual(['F', 'F']);
  });

  it('a guarded read is never evaluated when the guard fails', () => {
    sc.assign('scXs', sc.expr(['List', 1, 2, 3]));
    sc.assign('scK', 5);
    expect(
      run([
        'And',
        ['LessEqual', 'scK', 3],
        ['Greater', ['At', 'scXs', 'scK'], 0],
      ])
    ).toBe('False');
    sc.assign('scK', 2);
    expect(
      run([
        'And',
        ['LessEqual', 'scK', 3],
        ['Greater', ['At', 'scXs', 'scK'], 0],
      ])
    ).toBe('True');
  });

  it('operand types are still validated at canonicalization', () => {
    // The lazy route bypasses the framework validation; the canonical handler
    // runs it itself.
    expect(sc.expr(['And', 1, 2]).isValid).toBe(false);
    expect(sc.expr(['Or', 'True', 'False']).isValid).toBe(true);
  });

  it('an operand that evaluates to an error does not stop the walk', () => {
    // The answer does not depend on the order of the operands (three-valued
    // logic, `docs/ERROR-MODEL.md` §3): the walk goes on past a failed
    // operand to look for a decider. With none, the error is the answer.
    const r = run(['And', 'True', ['Error', "'x'"], ['scT']]);
    expect(r[0]).toBe('Error');
    expect(calls).toEqual(['T']);
    // A decider after the failed operand decides, and the walk stops there.
    expect(run(['And', ['Error', "'x'"], ['scF'], ['scT']])).toBe('False');
    expect(calls).toEqual(['F']);
    expect(run(['Or', ['Error', "'x'"], ['scT'], ['scF']])).toBe('True');
    expect(calls).toEqual(['T']);
  });

  it('the async route awaits async-only operands and short-circuits too', async () => {
    sc.declare('scAT', {
      signature: '() -> boolean',
      evaluateAsync: async () => {
        calls.push('AT');
        return sc.True;
      },
    });
    calls = [];
    expect(
      (await sc.expr(['And', ['scAT'], ['scF'], ['scAT']]).evaluateAsync()).json
    ).toBe('False');
    expect(calls).toEqual(['AT', 'F']);
    calls = [];
    expect(
      (await sc.expr(['Or', ['scF'], ['scAT'], ['scF']]).evaluateAsync()).json
    ).toBe('True');
    expect(calls).toEqual(['F', 'AT']);
  });

  it('an element-wise application evaluates every operand: the shape follows the TYPES', () => {
    // A collection-shaped operand (by type) makes the application element-wise
    // and the result a list — so it cannot short-circuit past the collection,
    // whichever way the collection is spelled: literal, symbol-bound, or the
    // value of a call. Every operand runs once, left to right.
    sc.declare('scL', {
      signature: '() -> list<boolean>',
      evaluate: () => {
        calls.push('L');
        return sc.expr(['List', 'True', 'False']);
      },
    });
    sc.assign('scFlags', sc.expr(['List', 'True', 'False']));
    expect(run(['And', 'False', ['List', 'True', 'False']])).toEqual([
      'List',
      'False',
      'False',
    ]);
    expect(run(['And', 'False', 'scFlags'])).toEqual([
      'List',
      'False',
      'False',
    ]);
    expect(run(['And', 'False', ['scL']])).toEqual(['List', 'False', 'False']);
    expect(calls).toEqual(['L']);
    expect(sc.expr(['And', 'False', ['scL']]).type.toString()).toBe(
      'list<boolean>'
    );
    expect(run(['Or', ['scT'], ['scL']])).toEqual(['List', 'True', 'True']);
    expect(calls).toEqual(['T', 'L']);
    // A tuple is atomic, not a broadcast source; an `unknown`-typed operand
    // is not collection-shaped and does not defeat short-circuiting.
    expect(run(['And', 'False', ['scUndeclaredFn']])).toBe('False');
  });

  it('Nand/Nor/Implies short-circuit the same way (ruled 2026-08-15)', () => {
    // `Nand` = ¬And: stops at the first False (→ True); `Nor` = ¬Or: stops at
    // the first True (→ False); `Implies`: a False antecedent decides (→ True)
    // without evaluating the consequent. None is reordered.
    expect(run(['Nand', ['scF'], ['scT']])).toBe('True');
    expect(calls).toEqual(['F']);
    expect(run(['Nand', ['scT'], ['scT']])).toBe('False');
    expect(calls).toEqual(['T', 'T']);
    expect(run(['Nor', ['scT'], ['scF']])).toBe('False');
    expect(calls).toEqual(['T']);
    expect(run(['Nor', ['scF'], ['scF']])).toBe('True');
    expect(calls).toEqual(['F', 'F']);
    expect(run(['Implies', ['scF'], ['scT']])).toBe('True');
    expect(calls).toEqual(['F']);
    expect(run(['Implies', ['scT'], ['scF']])).toBe('False');
    expect(calls).toEqual(['T', 'F']);
    expect(sc.expr(['Nor', 'q', 'p']).json).toEqual(['Nor', 'q', 'p']);
    // An absent operand reads as `False`, as for And/Or (user decision of
    // 2026-11-02, two-valued comparisons).
    expect(run(['Nand', 'True', 'Missing'])).toBe('True');
    expect(run(['Nand', 'Missing', 'False'])).toBe('True');
    expect(run(['Nor', 'False', 'Missing'])).toBe('True');
    expect(run(['Implies', 'True', 'Missing'])).toBe('False');
    expect(run(['Implies', 'Missing', 'False'])).toBe('True');
    expect(sc.expr(['Implies', 'Missing', 'True']).isValid).toBe(true);
    // `Nand`/`Nor` are NOT associative, so nesting is kept, unlike And/Or.
    expect(sc.expr(['Nand', ['Nand', 'a', 'b'], 'c']).json).toEqual([
      'Nand',
      ['Nand', 'a', 'b'],
      'c',
    ]);
  });

  describe('Nand, Nor and Implies that no operand decides hold the evaluated operands (CE-3826)', () => {
    const LIT = 'function lit(k: integer) { symbol("x", k) }\n';
    const value = (source: string) =>
      executeEpsil(new ComputeEngine(), LIT + source).value.json;

    it('the calls in the operands are evaluated, as for Xor', () => {
      expect(
        value(
          '[implies(lit(1), lit(2)), nand(lit(1), lit(2)), xor(lit(1), lit(2))]'
        )
      ).toEqual([
        'List',
        ['Implies', 'x1', 'x2'],
        ['Nand', 'x1', 'x2'],
        ['Xor', 'x1', 'x2'],
      ]);
      expect(value('nor(lit(1), lit(2))')).toEqual(['Nor', 'x1', 'x2']);
    });

    it.each(['Nand', 'Nor', 'Implies'])(
      '%s: evaluateAsync() gives the same operands, each evaluated once',
      async (head) => {
        const ce = new ComputeEngine();
        let count = 0;
        ce.declare('f', {
          signature: '(string) -> boolean',
          evaluate: ([x]: any) => {
            count += 1;
            return ce.symbol(x.string);
          },
        });
        const e = ce.expr([head, ['f', "'q'"], ['f', "'p'"]]);
        expect(e.evaluate().json).toEqual([head, 'q', 'p']);
        expect(count).toBe(2);
        expect((await e.evaluateAsync()).json).toEqual([head, 'q', 'p']);
        expect(count).toBe(4);
      }
    );

    it('N() gives the numeric value of the operands', () => {
      const ce = new ComputeEngine();
      ce.declare('t', 'real');
      const e = ce.expr(['Implies', ['Less', 'Pi', 't'], ['Less', 3, 't']]);
      expect(e.evaluate().has('Pi')).toBe(true);
      expect(e.N().operator).toBe('Implies');
      expect(e.N().has('Pi')).toBe(false);
    });

    it('an absent operand of a held Nor is written False', () => {
      const ce = new ComputeEngine();
      ce.declare('h', {
        signature: '(any) -> boolean | missing',
        evaluate: ([x]: any) => x,
      });
      expect(
        ce.expr(['Nor', 'p', 'q', ['h', 'Missing']]).evaluate().json
      ).toEqual(['Nor', 'p', 'q', 'False']);
    });

    it('the result keeps the library definition where the program shadows the name', () => {
      expect(
        value(
          'function nand(a, b) { a }\n' +
            'let v = std::nand(lit(1), lit(2))\n' +
            '[v, nand(lit(1), lit(2))]'
        )
      ).toEqual(['List', ['Nand', 'x1', 'x2'], 'x1']);
    });

    it.each(['And', 'Or', 'Nand', 'Nor', 'Implies'])(
      '%s: the result of evaluateAsync() is not a call of a function declared later under the name',
      async (head) => {
        const ce = new ComputeEngine();
        ce.declare('f', {
          signature: '(string) -> boolean',
          evaluate: ([x]: any) => ce.symbol(x.string),
        });
        ce.pushScope();
        const e = ce.expr([head, ['f', "'q'"], ['f', "'p'"]]);
        ce.declare(head, {
          signature: '(any, any) -> string',
          evaluate: () => ce.string('user'),
        });
        // The scope shadows the name, so the MathJSON form names the library:
        // `["Apply", ["Module", "And"], "q", "p"]`.
        const held = ['Apply', ['Module', head], 'q', 'p'];
        expect(e.evaluate().evaluate().json).toEqual(held);
        const value = await e.evaluateAsync();
        expect(value.evaluate().json).toEqual(held);
      }
    );
  });

  describe('an operand whose value is not a boolean is a failed operand (CE-4096)', () => {
    const newEngine = () => {
      const ce = new ComputeEngine();
      ce.declare('p', 'boolean');
      ce.declare('g', {
        signature: '(any) -> any',
        evaluate: ([x]: any) => x,
      });
      return ce;
    };
    /** The error for the value 5, with the breadcrumb `frames`. */
    const five = (...frames: [string, number][]) => [
      'Error',
      ['ErrorCode', "'incompatible-type'", "'boolean'", "'5'"],
      5,
      ['ErrorTrace', ...frames.map(([op, i]) => ['ErrorFrame', `'${op}'`, i])],
    ];
    /** The value of `expr`, which both routes must give. */
    const both = async (expr: any) => {
      const value = newEngine().expr(expr).evaluate();
      const asyncValue = await newEngine().expr(expr).evaluateAsync();
      expect(asyncValue.json).toEqual(value.json);
      return value.json;
    };

    it('the program of the issue gives the error', () => {
      const ce = new ComputeEngine();
      ce.declare('p', 'boolean');
      ce.declare('g', { signature: '(any) -> any', evaluate: ([x]) => x });
      const value = (e: any) => ce.expr(e).evaluate().json;
      expect(value(['And', 'p', ['g', 5]])).toEqual(five(['And', 2]));
      expect(value(['Or', 'p', ['g', 5]])).toEqual(five(['Or', 2]));
      expect(value(['And', 'True', ['g', 5]])).toEqual(five(['And', 2]));
      expect(value(['Implies', 'True', ['g', 5]])).toEqual(
        five(['Implies', 2])
      );
      expect(value(['Xor', 'p', ['g', 5]])).toEqual(five(['Xor', 2]));
    });

    it.each(['And', 'Or', 'Nand', 'Nor', 'Implies'])(
      '%s: the error has one frame, at the position of the operand',
      async (head) => {
        expect(await both([head, 'p', ['g', 5]])).toEqual(five([head, 2]));
        expect(await both([head, ['g', 5], 'p'])).toEqual(five([head, 1]));
        // Equal operands are not reduced to one, or to `True`.
        expect(await both([head, ['g', 5], ['g', 5]])).toEqual(five([head, 1]));
      }
    );

    it.each(['And', 'Or', 'Nand', 'Nor', 'Implies'])(
      '%s: the condition of If and Which gives the same error',
      async (head) => {
        expect(await both(['If', [head, 'p', ['g', 5]], 1, 2])).toEqual(
          five([head, 2], ['If', 1])
        );
        expect(await both(['If', [head, ['g', 5], 'p'], 1, 2])).toEqual(
          five([head, 1], ['If', 1])
        );
        expect(
          await both(['Which', [head, 'p', ['g', 5]], 1, 'True', 2])
        ).toEqual(five([head, 2], ['Which', 1]));
      }
    );

    it.each([
      ['Nand', 'And', ['False', 'True']],
      ['Nor', 'Or', ['True', 'False']],
    ])('%s does not read a user function %s', (name, connective, ops) => {
      const ce = new ComputeEngine();
      ce.pushScope();
      ce.declare(connective, '(boolean, boolean) -> boolean');
      const last = name === 'Nand' ? 'True' : 'False';
      const value = ce.expr([name, [connective, ...ops], last]).evaluate();
      expect(value.json).toEqual(['Not', [connective, ...ops]]);
    });

    it('the error of a nested condition has the frame of each operator', async () => {
      expect(
        await both(['Which', 'False', 1, ['Not', ['g', 5]], 2, 'True', 3])
      ).toEqual(five(['Not', 1], ['Which', 3]));
      expect(await both(['If', ['And', 'p', ['Not', ['g', 5]]], 1, 2])).toEqual(
        five(['Not', 1], ['And', 2], ['If', 1])
      );
    });

    it('an undecided condition keeps only the operands that are not decided', () => {
      const value = newEngine()
        .expr(['If', ['And', ['Less', 1, 2], 'p'], 1, 2])
        .evaluate();
      expect(value.json).toEqual(['If', 'p', 1, 2]);
    });

    it('an operand that decides wins, before or after the failed operand', async () => {
      for (const [expr, expected] of [
        [['And', ['g', 5], 'False'], 'False'],
        [['And', ['g', 5], ['g', 'Missing']], 'False'],
        [['Or', ['g', 5], 'True'], 'True'],
        [['Nand', ['g', 5], 'False'], 'True'],
        [['Nor', ['g', 5], 'True'], 'False'],
        [['Implies', ['g', 5], 'True'], 'True'],
        [['Implies', 'False', ['g', 5]], 'True'],
      ] as [any, string][]) {
        expect(await both(expr)).toBe(expected);
        expect(await both(['If', expr, 1, 2])).toBe(
          expected === 'True' ? 1 : 2
        );
      }
    });

    it('the error is the one of the first failed operand', async () => {
      const failed = ['g', ['Error', "'x'"]];
      expect(await both(['And', ['g', 5], failed])).toEqual(five(['And', 1]));
      expect(JSON.stringify(await both(['And', failed, ['g', 5]]))).toContain(
        "'x'"
      );
      expect(await both(['If', ['And', ['g', 5], failed], 1, 2])).toEqual(
        five(['And', 1], ['If', 1])
      );
    });

    it('a list operand has the error only in the cells that are not decided', async () => {
      const list = ['List', 'True', 'False'];
      const cells = ['List', five(['And', 2]), 'False'];
      expect(await both(['And', list, ['g', 5]])).toEqual(cells);
      expect(await both(['And', ['g', list], ['g', 5]])).toEqual(cells);
    });

    it('a list operand with no value does not hide the error', () => {
      const ce = newEngine();
      ce.declare('L', 'list<boolean>');
      expect(ce.expr(['And', 'L', ['g', 5]]).evaluate().json).toEqual(
        five(['And', 2])
      );
      expect(ce.expr(['And', 'L', ['g', 5], 'False']).evaluate().json).toBe(
        'False'
      );
    });

    it.each(['And', 'Or', 'Nand', 'Nor', 'Implies'])(
      '%s: a condition with a list operand names the connective as written',
      (head) => {
        const ce = newEngine();
        ce.declare('L', 'list<boolean>');
        const value = (e: any) => ce.expr(e).evaluate().json;
        expect(value(['If', [head, 'L', ['g', 5]], 1, 2])).toEqual(
          five([head, 2], ['If', 1])
        );
        // The condition is the list that the connective gives.
        const call = [head, ['List', 'True', 'False'], ['g', 5]];
        expect(value(['If', call, 1, 2])).toEqual(['If', value(call), 1, 2]);
        // The first failed operand gives the error, also beside a list.
        const failed = ['g', ['Error', "'x'"]];
        if (head !== 'Implies')
          expect(value(['If', [head, ['g', 5], 'L', failed], 1, 2])).toEqual(
            five([head, 1], ['If', 1])
          );
        // A list of booleans selects at each position.
        for (const q of ['True', 'False']) {
          const mask = [head, ['List', 'True', 'False'], ['g', q]];
          expect(value(['If', mask, 1, 2])).toEqual([
            'List',
            ...(value(mask) as any[])
              .slice(1)
              .map((x) => (x === 'True' ? 1 : 2)),
          ]);
        }
      }
    );

    it('a value that can still be a boolean is kept', () => {
      const ce = newEngine();
      ce.declare('w', 'any');
      const held = ce.expr(['And', 'p', ['g', 'w']]).evaluate();
      expect(held.json).toEqual(['And', 'p', 'w']);
      ce.assign('w', 5);
      expect(held.evaluate().json).toEqual(five(['And', 2]));
      ce.assign('w', true);
      expect(held.evaluate().json).toBe('p');
    });

    it.each([
      'real',
      'string',
      'boolean',
      'boolean | real',
      'any',
      'error',
      'never',
      'list<real>',
      'set<real>',
      'tuple<real, real>',
      'nothing',
    ])(
      'a symbol of type %s is refused as a value when it is refused as written',
      (type) => {
        const ce = newEngine();
        ce.declare('v', type);
        const written = ce.expr(['And', 'p', 'v']).evaluate();
        const value = ce.expr(['And', 'p', ['g', 'v']]).evaluate();
        expect(value.json).toEqual(written.json);
      }
    );
  });

  it('collection-valued operands still broadcast element-wise', () => {
    expect(
      run(['And', ['List', 'True', 'False'], ['List', 'True', 'True']])
    ).toEqual(['List', 'True', 'False']);
    sc.assign('scBs', sc.expr(['List', 'True', 'False']));
    // The collection only appears once the symbol is evaluated.
    expect(run(['And', 'scBs', 'True'])).toEqual(['List', 'True', 'False']);
    expect(run(['Or', 'scBs', ['List', 'False', 'False']])).toEqual([
      'List',
      'True',
      'False',
    ]);
  });

  describe('a list that evaluation gives, beside a list that has a value on entry (CE-825)', () => {
    // The driver maps a call over its list operands before the handler runs,
    // but not when an operand is a list by type that has no value yet
    // (`u > 0`). The handler then evaluates each operand, and it must give
    // the call back to the driver. It did so only when no operand was a list
    // value on entry, so `And(u > 0, c)` stayed `And([...], [...])`.
    const ce = new ComputeEngine();
    let ran: string[] = [];
    ce.declare('u', 'list<real>');
    ce.declare('c', 'list<boolean>');
    ce.declare('short', 'list<boolean>');
    ce.declare('noValue', 'list<boolean>');
    ce.assign('u', ce.expr(['List', 1, 2, 3]));
    ce.assign('c', ce.expr(['List', 'True', 'False', 'True']));
    ce.assign('short', ce.expr(['List', 'True', 'False']));
    ce.declare('listCall', {
      signature: '() -> list<boolean>',
      evaluate: () => {
        ran.push('L');
        return ce.expr(['List', 'True', 'True', 'False']);
      },
    });
    ce.declare('trueCall', {
      signature: '() -> boolean',
      evaluate: () => {
        ran.push('T');
        return ce.True;
      },
    });
    ce.declare('asyncListCall', {
      signature: '() -> list<boolean>',
      evaluateAsync: async () => {
        ran.push('A');
        return ce.expr(['List', 'True', 'True', 'False']);
      },
    });
    // `[True, True, True]` when evaluated.
    const positive = ['Greater', 'u', 0];
    const list = (...xs: boolean[]) => [
      'List',
      ...xs.map((x) => (x ? 'True' : 'False')),
    ];
    const value = (json: any): any => {
      ran = [];
      return ce.expr(json).evaluate().json;
    };

    it('each connective gives a list, with the list symbol first or last', () => {
      const cases: [string, any, any][] = [
        // operator, (u > 0, c), (c, u > 0)
        ['And', list(true, false, true), list(true, false, true)],
        ['Or', list(true, true, true), list(true, true, true)],
        ['Nand', list(false, true, false), list(false, true, false)],
        ['Nor', list(false, false, false), list(false, false, false)],
        ['Implies', list(true, false, true), list(true, true, true)],
      ];
      for (const [op, computedFirst, symbolFirst] of cases) {
        expect(value([op, positive, 'c'])).toEqual(computedFirst);
        expect(value([op, 'c', positive])).toEqual(symbolFirst);
        // A literal list is a list value on entry, as the symbol is.
        expect(value([op, positive, list(true, false, true)])).toEqual(
          computedFirst
        );
      }
    });

    it('more than two operands', () => {
      expect(value(['And', positive, 'c', ['Less', 'u', 3]])).toEqual(
        list(true, false, false)
      );
      // A scalar that decides a scalar connective does not replace the list.
      expect(value(['And', 'False', 'c', positive])).toEqual(
        list(false, false, false)
      );
      expect(value(['Or', 'c', 'True', positive])).toEqual(
        list(true, true, true)
      );
      // An unknown boolean stays in the cells that it decides.
      expect(value(['And', 'p', positive, 'c'])).toEqual([
        'List',
        'p',
        'False',
        'p',
      ]);
    });

    it('each operand is evaluated one time, left to right', () => {
      expect(value(['And', ['listCall'], 'c'])).toEqual(
        list(true, false, false)
      );
      expect(ran).toEqual(['L']);
      expect(value(['Or', 'c', ['trueCall'], ['listCall']])).toEqual(
        list(true, true, true)
      );
      expect(ran).toEqual(['T', 'L']);
    });

    it('the asynchronous evaluation gives the same list', async () => {
      ran = [];
      expect(
        (await ce.expr(['And', ['asyncListCall'], 'c']).evaluateAsync()).json
      ).toEqual(list(true, false, false));
      expect(ran).toEqual(['A']);
      expect(
        (await ce.expr(['Implies', positive, 'c']).evaluateAsync()).json
      ).toEqual(list(true, false, true));
    });

    it('lists of different lengths are an error', () => {
      expect(ce.expr(['And', positive, 'short']).evaluate().toString()).toBe(
        'Error("incompatible-dimensions", "3 vs 2")'
      );
      expect(ce.expr(['Or', 'short', positive]).evaluate().toString()).toBe(
        'Error("incompatible-dimensions", "2 vs 3")'
      );
    });

    it('an operand that is a list by type and evaluates to an absent value', () => {
      // `At(rows, 5)` has the type `list<boolean>`, so the driver does not
      // map the call, and it evaluates to `Missing`, which a connective reads
      // as `False`. The result is still a list, as the type says.
      ce.declare('rows', 'list<list<boolean>>');
      ce.assign('rows', ce.expr(['List', list(true, false, true)]));
      const absent = ['At', 'rows', 5];
      expect(ce.expr(['And', absent, 'c']).type.toString()).toBe(
        'list<boolean>'
      );
      expect(value(['And', absent, 'c'])).toEqual(list(false, false, false));
      expect(value(['And', 'c', absent])).toEqual(list(false, false, false));
      expect(value(['Or', absent, 'c'])).toEqual(list(true, false, true));
      expect(value(['Nand', absent, 'c'])).toEqual(list(true, true, true));
      expect(value(['And', absent, positive])).toEqual(
        list(false, false, false)
      );
      // A row that exists is zipped with the other list.
      expect(value(['And', ['At', 'rows', 1], 'c'])).toEqual(
        list(true, false, true)
      );
    });

    it('a list symbol that has no value keeps the call symbolic', () => {
      // The driver does not map a call that has such an operand, so the
      // handler must not give the call back to it without end.
      expect(value(['And', 'c', 'noValue'])).toEqual([
        'And',
        list(true, false, true),
        'noValue',
      ]);
      expect(value(['And', positive, 'c', 'noValue'])).toEqual([
        'And',
        list(true, true, true),
        list(true, false, true),
        'noValue',
      ]);
      expect(value(['Nor', 'noValue', positive, 'c'])).toEqual([
        'Nor',
        'noValue',
        list(true, true, true),
        list(true, false, true),
      ]);
    });
  });

  it('an operand that evaluates to an error is the answer of an element-wise application', () => {
    // `Sin(P) < [1, 2]` fails with a length error (3 vs 2). Broadcast, the
    // one error was copied into each of the three cells of the other operand.
    const ce = new ComputeEngine();
    ce.assign('P', ce.expr(['List', 5, 6, 7]));
    const bad = ['Less', ['Sin', 'P'], ['List', 1, 2]];
    const good = ['Greater', ['Sin', 'P'], 0];
    const err = 'Error("incompatible-dimensions", "3 vs 2")';
    for (const op of ['And', 'Or', 'Xor', 'Nand', 'Nor', 'Implies']) {
      expect(ce.expr([op, bad, good]).evaluate().toString()).toBe(err);
      expect(ce.expr([op, good, bad]).evaluate().toString()).toBe(err);
    }
    expect(ce.expr(['Not', bad]).evaluate().toString()).toBe(err);
    // An operand that decides the result still absorbs the error.
    expect(ce.expr(['And', 'False', bad]).evaluate().symbol).toBe('False');
    expect(ce.expr(['Or', bad, 'True']).evaluate().symbol).toBe('True');
    // A genuine list-of-booleans broadcast is unchanged.
    expect(
      ce
        .expr(['Or', ['List', 'True', 'False'], ['List', 'False', 'False']])
        .evaluate()
        .toString()
    ).toBe('[True,False]');
  });

  it('an absent operand reads as False (user decision of 2026-11-02)', () => {
    expect(run(['And', 'Missing', 'False'])).toBe('False');
    expect(run(['And', 'True', 'Missing'])).toBe('False');
    expect(run(['Or', 'Missing', 'True'])).toBe('True');
    expect(run(['Or', 'False', 'Missing'])).toBe('False');
  });

  it('symbolic simplifications are order-independent and still fire', () => {
    expect(run(['And', 'p', ['Not', 'p']])).toBe('False');
    expect(run(['Or', ['Not', 'p'], 'p'])).toBe('True');
    expect(run(['Or', 'p', ['And', 'p', 'q']])).toBe('p');
    expect(run(['And', 'p', ['Or', 'q', 'p']])).toBe('p');
    // Hidden one level down (as `toCNF`'s distribution builds them).
    expect(run(['Or', ['Not', 'A'], ['Or', 'A', ['Not', 'C']]])).toBe('True');
  });
});

describe('Boolean identities beside an unknown', () => {
  const T = { sym: 'True' };
  const F = { sym: 'False' };

  it('folds Nand, Nor, Implies and Equivalent with a constant or a repeated operand', () => {
    expect(box(['Nand', T, 'A'])).toBe('!A');
    expect(box(['Nor', F, 'A'])).toBe('!A');
    expect(box(['Implies', T, 'A'])).toBe('A');
    expect(box(['Implies', 'A', F])).toBe('!A');
    expect(box(['Implies', 'A', 'A'])).toBe('True');
    expect(box(['Nand', 'A', 'A'])).toBe('!A');
    expect(box(['Nor', 'A', 'A'])).toBe('!A');
    expect(box(['Equivalent', 'A', 'A'])).toBe('True');
  });

  it('leaves a connective with two distinct unknowns alone', () => {
    expect(box(['Nand', T, 'A', 'B'])).toBe('Nand(True, A, B)');
    expect(box(['Implies', 'A', 'B'])).toBe('Implies(A, B)');
  });
});

describe('A quantifier over an empty finite domain', () => {
  test.each([
    // A body that does not read the variable
    [['Exists', ['Element', 'y', ['Set']], ['Greater', 1, 0]], 'False'],
    [['ForAll', ['Element', 'y', ['Set']], ['Less', 1, 0]], 'True'],
    [['Exists', ['Element', 'y', ['Set']], ['Greater', 'z', 0]], 'False'],
    [['Exists', ['Element', 'y', 'EmptySet'], 'True'], 'False'],
    [['ForAll', ['Element', 'y', 'EmptySet'], 'False'], 'True'],
    // An inner quantifier, evaluated for each value of the outer variable
    [
      [
        'Exists',
        ['Element', 'x', ['Set', 1]],
        ['Exists', ['Element', 'y', ['Set']], ['Greater', 'x', 0]],
      ],
      'False',
    ],
    [
      [
        'ForAll',
        ['Element', 'x', ['Set', 1]],
        ['ForAll', ['Element', 'y', ['Set']], ['Less', 'x', 0]],
      ],
      'True',
    ],
  ])('%j', (expr, expected) => expect(box(expr)).toBe(expected));
});
