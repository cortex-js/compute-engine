import { ComputeEngine } from '../../../src/compute-engine.js';
import { engine as ce } from '../../utils.js';
import type { MathJsonExpression } from '../../../src/math-json/types.js';

describe('Logic', () => {
  it('should parse True and False', () => {
    expect(ce.parse('\\top').json).toMatchInlineSnapshot(`True`);
    expect(ce.parse('\\bot').json).toMatchInlineSnapshot(`False`);
    expect(ce.parse('\\mathrm{True}').json).toMatchInlineSnapshot(`True`);
    expect(ce.parse('\\operatorname{False}').json).toMatchInlineSnapshot(
      `False`
    );
    expect(ce.parse('\\mathsf{T}').json).toMatchInlineSnapshot(`True`);
    expect(ce.parse('\\mathsf{F}').json).toMatchInlineSnapshot(`False`);
  });

  it('should parse Not', () => {
    const neg = ce.parse('\\neg p');
    expect(neg.json).toMatchInlineSnapshot(`
      [
        Not,
        p,
      ]
    `);
    const lnot = ce.parse('\\lnot p');
    expect(lnot.json).toMatchInlineSnapshot(`
      [
        Not,
        p,
      ]
    `);
    // With `p` a boolean, `\operatorname{not} p` is not a product.
    // Boxing declares nothing, so `ce.infer()` commits the type of the
    // uses above.
    ce.infer([neg, lnot]);
    expect(ce.parse('\\operatorname{not} p').json).toMatchInlineSnapshot(`
      [
        Tuple,
        Not,
        p,
      ]
    `);
  });
  it('should parse And', () => {
    expect(ce.parse('p \\land q').json).toMatchInlineSnapshot(`
      [
        And,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\wedge q').json).toMatchInlineSnapshot(`
      [
        And,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\& q').json).toMatchInlineSnapshot(`
      [
        And,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\operatorname{and} q').json).toMatchInlineSnapshot(`
      [
        And,
        p,
        q,
      ]
    `);
  });

  it('should parse Or', () => {
    expect(ce.parse('p \\lor q').json).toMatchInlineSnapshot(`
      [
        Or,
        p,
        q,
      ]
    `);
  });

  // https://github.com/cortex-js/compute-engine/issues/156
  it('should parse logical operators with correct precedence (issue #156)', () => {
    // Logical operators should have lower precedence than relational operators
    // so expressions like `3=4\vee 7=8` parse as `(3=4) \vee (7=8)`
    expect(ce.parse('3=4\\vee 7=8').json).toMatchInlineSnapshot(`
      [
        Or,
        [
          Equal,
          3,
          4,
        ],
        [
          Equal,
          7,
          8,
        ],
      ]
    `);

    // Set relations with logical And
    expect(ce.parse('A\\subseteq B\\wedge\\emptyset\\subset B').json)
      .toMatchInlineSnapshot(`
      [
        And,
        [
          SubsetEqual,
          A,
          B,
        ],
        [
          Subset,
          EmptySet,
          B,
        ],
      ]
    `);
  });

  // https://github.com/cortex-js/compute-engine/issues/243
  it('should parse Or with comparisons correctly (issue #243)', () => {
    // Comparisons should bind tighter than logic operators
    expect(ce.parse('x = 1 \\vee x = 2').json).toMatchInlineSnapshot(`
      [
        Or,
        [
          Equal,
          x,
          1,
        ],
        [
          Equal,
          x,
          2,
        ],
      ]
    `);

    expect(ce.parse('x = 1 \\lor y = 2').json).toMatchInlineSnapshot(`
      [
        Or,
        [
          Equal,
          x,
          1,
        ],
        [
          Equal,
          y,
          2,
        ],
      ]
    `);

    expect(ce.parse('a < 1 \\land b > 2').json).toMatchInlineSnapshot(`
      [
        And,
        [
          Less,
          a,
          1,
        ],
        [
          Less,
          2,
          b,
        ],
      ]
    `);
  });

  it('should parse complex nested logic expressions', () => {
    // AND binds tighter than OR: a = b ∧ c = d ∨ g = f → ((a = b) ∧ (c = d)) ∨ (g = f)
    // Note: using 'g' instead of 'e' since 'e' is parsed as ExponentialE
    expect(ce.parse('a = b \\land c = d \\lor g = f').json)
      .toMatchInlineSnapshot(`
      [
        Or,
        [
          And,
          [
            Equal,
            a,
            b,
          ],
          [
            Equal,
            c,
            d,
          ],
        ],
        [
          Equal,
          g,
          f,
        ],
      ]
    `);

    // OR binds tighter than implies: a ∨ b → c parses as (a ∨ b) → c
    expect(ce.parse('a \\lor b \\implies c').json).toMatchInlineSnapshot(`
      [
        Implies,
        [
          Or,
          a,
          b,
        ],
        c,
      ]
    `);

    // Chained implications are right-associative: a → b → c parses as a → (b → c)
    expect(ce.parse('a \\implies b \\implies c').json).toMatchInlineSnapshot(`
      [
        Implies,
        a,
        [
          Implies,
          b,
          c,
        ],
      ]
    `);

    // Comparison with implication: x < 1 → y > 2
    expect(ce.parse('x < 1 \\implies y > 2').json).toMatchInlineSnapshot(`
      [
        Implies,
        [
          Less,
          x,
          1,
        ],
        [
          Less,
          2,
          y,
        ],
      ]
    `);
  });

  it('should parse Not with comparisons and logic operators', () => {
    // \lnot has high precedence (880), so it only applies to the next symbol
    // \lnot x = 1 \lor y = 2 parses as ((\lnot x) = 1) \lor (y = 2)
    expect(ce.parse('\\lnot x = 1 \\lor y = 2').json).toMatchInlineSnapshot(`
      [
        Or,
        [
          Equal,
          [
            Not,
            x,
          ],
          1,
        ],
        [
          Equal,
          y,
          2,
        ],
      ]
    `);

    // To negate a comparison, use parentheses: \lnot(x = 1)
    expect(ce.parse('\\lnot(x = 1) \\lor y = 2').json).toMatchInlineSnapshot(`
      [
        Or,
        [
          Not,
          [
            Equal,
            x,
            1,
          ],
        ],
        [
          Equal,
          y,
          2,
        ],
      ]
    `);

    // Double negation is simplified during canonicalization
    expect(ce.parse('\\lnot \\lnot p').json).toMatchInlineSnapshot(`p`);

    // Not with And (using parentheses)
    expect(ce.parse('\\lnot (a \\land b)').json).toMatchInlineSnapshot(`
      [
        Not,
        [
          And,
          a,
          b,
        ],
      ]
    `);
  });

  it('should parse equivalence with logic operators', () => {
    // Equivalence binds looser than Or
    expect(ce.parse('a \\lor b \\iff c \\lor d').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        [
          Or,
          a,
          b,
        ],
        [
          Or,
          c,
          d,
        ],
      ]
    `);

    // Equivalence with And
    expect(ce.parse('a \\land b \\iff c \\land d').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        [
          And,
          a,
          b,
        ],
        [
          And,
          c,
          d,
        ],
      ]
    `);
  });

  it('should parse mixed comparisons and logic', () => {
    // Multiple comparisons with multiple logic operators
    expect(ce.parse('x = 1 \\land y = 2 \\land z = 3').json)
      .toMatchInlineSnapshot(`
      [
        And,
        [
          Equal,
          x,
          1,
        ],
        [
          Equal,
          y,
          2,
        ],
        [
          Equal,
          z,
          3,
        ],
      ]
    `);

    // Inequality chain with Or
    expect(ce.parse('x < 0 \\lor x > 10').json).toMatchInlineSnapshot(`
      [
        Or,
        [
          Less,
          x,
          0,
        ],
        [
          Less,
          10,
          x,
        ],
      ]
    `);

    // Complex: (a ≤ b) ∧ (b ≤ c) → (a ≤ c)
    expect(ce.parse('a \\leq b \\land b \\leq c \\implies a \\leq c').json)
      .toMatchInlineSnapshot(`
      [
        Implies,
        [
          And,
          [
            LessEqual,
            a,
            b,
          ],
          [
            LessEqual,
            b,
            c,
          ],
        ],
        [
          LessEqual,
          a,
          c,
        ],
      ]
    `);
  });

  it('should parse Implies', () => {
    expect(ce.parse('p \\Rightarrow q').json).toMatchInlineSnapshot(`
      [
        Implies,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\implies q').json).toMatchInlineSnapshot(`
      [
        Implies,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\operatorname{implies} q').json).toMatchInlineSnapshot(`
      [
        Implies,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\mathrm{implies} q').json).toMatchInlineSnapshot(`
      [
        Implies,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\text{implies} q').json).toMatchInlineSnapshot(`
      [
        Implies,
        p,
        q,
      ]
    `);
    // Same precedence and associativity as `\\implies`.
    expect(
      ce.parse('p \\lor q \\operatorname{implies} r \\operatorname{iff} s').json
    ).toMatchInlineSnapshot(`
      [
        Equivalent,
        [
          Implies,
          [
            Or,
            p,
            q,
          ],
          r,
        ],
        s,
      ]
    `);
  });

  // \rightarrow used to parse as Implies (issue #156); it is now the
  // mapping arrow To, same as \to — `f: A \rightarrow B` is far more common
  // than \rightarrow-as-implication. \Rightarrow/\implies are implication.
  it('should parse lowercase arrow as To (mapping arrow)', () => {
    expect(ce.parse('p \\rightarrow q').json).toMatchInlineSnapshot(`
      [
        To,
        p,
        q,
      ]
    `);
    expect(ce.parse('f: \\mathbb{R} \\rightarrow \\mathbb{R}').json)
      .toMatchInlineSnapshot(`
      [
        Colon,
        f,
        [
          To,
          RealNumbers,
          RealNumbers,
        ],
      ]
    `);
  });

  it('should parse long arrow variants as Implies', () => {
    expect(ce.parse('p \\Longrightarrow q').json).toMatchInlineSnapshot(`
      [
        Implies,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\longrightarrow q').json).toMatchInlineSnapshot(`
      [
        Implies,
        p,
        q,
      ]
    `);
  });

  it('should parse Equivalent', () => {
    expect(ce.parse('p \\Leftrightarrow q').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\iff q').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\operatorname{iff} q').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\mathrm{iff} q').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\text{iff} q').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        p,
        q,
      ]
    `);
  });

  // https://github.com/cortex-js/compute-engine/issues/156
  it('should parse lowercase arrow as Equivalent', () => {
    // \leftrightarrow should parse as Equivalent
    expect(ce.parse('p \\leftrightarrow q').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        p,
        q,
      ]
    `);
    // With comparisons
    expect(ce.parse('1=1 \\leftrightarrow 4>5').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        [
          Equal,
          1,
          1,
        ],
        [
          Less,
          5,
          4,
        ],
      ]
    `);
  });

  it('should parse long arrow variants as Equivalent', () => {
    expect(ce.parse('p \\Longleftrightarrow q').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\longleftrightarrow q').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        p,
        q,
      ]
    `);
  });

  it('should parse XOR', () => {
    // `\veebar` is the XOR trigger. `\oplus` deliberately parses to the
    // inert `CirclePlus` head instead: in algebraic sources it denotes a
    // custom binary operation, and parsing it as `Xor` would infer boolean
    // types for its operands. Logic consumers can map CirclePlus → Xor.
    expect(ce.parse('p \\veebar q').json).toMatchInlineSnapshot(`
      [
        Xor,
        p,
        q,
      ]
    `);
    expect(ce.parse('p \\oplus q').json).toMatchInlineSnapshot(`
      [
        CirclePlus,
        p,
        q,
      ]
    `);
  });

  it('should parse NAND', () => {
    expect(ce.parse('p \\uparrow q').json).toMatchInlineSnapshot(`
      [
        Tuple,
        p,
        [
          Error,
          'unexpected-command',
          [
            LatexString,
            '\\uparrow',
          ],
        ],
        q,
      ]
    `);
  });

  it('should parse NOR', () => {
    expect(ce.parse('p \\downarrow q').json).toMatchInlineSnapshot(`
      [
        Tuple,
        p,
        [
          Error,
          'unexpected-command',
          [
            LatexString,
            '\\downarrow',
          ],
        ],
        q,
      ]
    `);
  });

  it('should parse XNOR', () => {
    expect(ce.parse('p \\iff q').json).toMatchInlineSnapshot(`
      [
        Equivalent,
        p,
        q,
      ]
    `);
  });

  it('should parse ForAll', () => {
    expect(ce.parse('\\forall x').json).toMatchInlineSnapshot(`
      [
        Tuple,
        [
          Error,
          'unexpected-command',
          [
            LatexString,
            '\\forall',
          ],
        ],
        x,
      ]
    `);
  });

  it('should parse Exists', () => {
    expect(ce.parse('\\exists x').json).toMatchInlineSnapshot(`
      [
        Tuple,
        [
          Error,
          'unexpected-command',
          [
            LatexString,
            '\\exists',
          ],
        ],
        x,
      ]
    `);
  });

  it('should parse ExistsUnique', () => {
    expect(ce.parse('\\exists! x').json).toMatchInlineSnapshot(`
      [
        Sequence,
        [
          Error,
          'unexpected-command',
          [
            LatexString,
            '\\exists',
          ],
        ],
        [
          Factorial,
          [
            Error,
            'missing',
            [
              LatexString,
              '!',
            ],
          ],
        ],
      ]
    `);
  });

  // Complete quantified expressions with body
  it('should parse ForAll with comma separator', () => {
    expect(ce.parse('\\forall x, x>0').json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
  });

  it('should parse ForAll with various separators', () => {
    // With \mid separator
    expect(ce.parse('\\forall x \\mid x>0').json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
    // With dot separator
    expect(ce.parse('\\forall x. x>0').json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
    // With dot separator (no space after dot) - issue #157
    expect(ce.parse('\\forall x.x>0').json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
    // With colon separator
    expect(ce.parse('\\forall x: x>0').json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
    // With parentheses (the body sheds its `Delimiter` parse sugar: the
    // quantifiers canonicalize their held operands)
    expect(ce.parse('\\forall x (x>0)').json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
  });

  // Note: P(x) is automatically inferred as a predicate inside quantifier scopes
  // because P is a single uppercase letter followed by parentheses
  it('should parse ForAll with set membership', () => {
    expect(ce.parse('\\forall x \\in S, P(x)').json).toMatchInlineSnapshot(`
      [
        ForAll,
        [
          Element,
          x,
          S,
        ],
        [
          Predicate,
          P,
          x,
        ],
      ]
    `);
  });

  // https://github.com/cortex-js/compute-engine/issues/157
  it('should parse ForAll with dot separator and no space (issue #157)', () => {
    expect(ce.parse('\\forall x.x\\in A').json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Element,
          x,
          A,
        ],
      ]
    `);
    expect(ce.parse('\\forall x.x>0').json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
    expect(ce.parse('\\exists y.y<10').json).toMatchInlineSnapshot(`
      [
        Exists,
        y,
        [
          Less,
          y,
          10,
        ],
      ]
    `);
  });

  it('should parse Exists with body', () => {
    expect(ce.parse('\\exists x, x>0').json).toMatchInlineSnapshot(`
      [
        Exists,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
  });

  it('should parse ExistsUnique with body', () => {
    expect(ce.parse('\\exists! x, x=0').json).toMatchInlineSnapshot(`
      [
        ExistsUnique,
        x,
        [
          Equal,
          x,
          0,
        ],
      ]
    `);
  });

  it('should parse NotForAll with body', () => {
    expect(ce.parse('\\lnot\\forall x, x>0').json).toMatchInlineSnapshot(`
      [
        NotForAll,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
  });

  it('should parse NotExists with body', () => {
    expect(ce.parse('\\lnot\\exists x, x>0').json).toMatchInlineSnapshot(`
      [
        NotExists,
        x,
        [
          Less,
          0,
          x,
        ],
      ]
    `);
  });

  // A condition followed by a PARENTHESIZED body, with no separator: the
  // group is the body, not an implicit product with the condition.
  // A fresh engine per case: the shared `ce` has already inferred `x` as a
  // boolean from the bare-symbol quantifier cases above.
  const parseJson = (latex: string): string =>
    JSON.stringify(new ComputeEngine().parse(latex).json);

  it('reads a predicate application in the CONDITION like in the body', () => {
    // The condition is parsed in quantifier scope, like the body: both
    // occurrences of `P(x)` produce `Predicate` (ruled 2026-08-05; the
    // condition used to parse OUTSIDE the scope, yielding the application
    // `["P","x"]` in the condition but `Predicate` in the body).
    expect(parseJson('\\forall P(x), P(x)')).toBe(
      '["ForAll",["Predicate","P","x"],["Predicate","P","x"]]'
    );
    expect(parseJson('\\exists Q(a,b), Q(a,b)')).toBe(
      '["Exists",["Predicate","Q","a","b"],["Predicate","Q","a","b"]]'
    );
    // A predicate inside a compound condition gets the same treatment.
    expect(parseJson('\\forall P(x) > 0, P(x) < 1')).toBe(
      '["ForAll",["Less",0,["Predicate","P","x"]],["Less",["Predicate","P","x"],1]]'
    );
    // An unknown call stays an application in both positions. Its effects
    // are unknown, so the condition retains the written direction.
    expect(parseJson('\\forall f(x) > 0, f(x) < 1')).toBe(
      '["ForAll",["Greater",["f","x"],0],["Less",["f","x"],1]]'
    );
  });

  it('should parse a condition with an undelimited parenthesized body', () => {
    const forAll = '["ForAll",["Less",0,"x"],["Less",0,["Power","x",2]]]';
    expect(parseJson('\\forall x > 0 (x^2 > 0)')).toBe(forAll);
    // ... the same shape as the comma form
    expect(parseJson('\\forall x > 0, x^2 > 0')).toBe(forAll);
    expect(parseJson('\\exists x > 0 (x^2 = 2)')).toBe(
      '["Exists",["Less",0,"x"],["Equal",["Power","x",2],2]]'
    );
    expect(parseJson('\\exists! x > 0 (x^2 = 2)')).toBe(
      '["ExistsUnique",["Less",0,"x"],["Equal",["Power","x",2],2]]'
    );
    expect(parseJson('\\lnot\\forall x > 0 (x^2 > 0)')).toBe(
      '["NotForAll",["Less",0,"x"],["Less",0,["Power","x",2]]]'
    );
    expect(parseJson('\\lnot\\exists x > 0 (x^2 > 0)')).toBe(
      '["NotExists",["Less",0,"x"],["Less",0,["Power","x",2]]]'
    );
    // A set-membership condition, and the `\left(...\right)` spelling
    expect(parseJson('\\forall x \\in S (x > 0)')).toBe(
      '["ForAll",["Element","x","S"],["Less",0,"x"]]'
    );
    expect(parseJson('\\forall x > 0 \\left(x^2 > 0\\right)')).toBe(forAll);
  });

  it('should not read a parenthesized factor as a quantifier body', () => {
    // `2(y+1)` is an implicit product in the condition, not a body: the group
    // is arithmetic, so this stays the standalone-condition form.
    expect(parseJson('\\forall x > 2(y+1)')).toBe(
      '["ForAll",["Less",["Multiply",2,["Add","y",1]],"x"],"True"]'
    );
    // Same with a space before the group: a group is a body only when it is
    // shaped like a proposition. A function application (`\sin y`) or an
    // arithmetic expression is a factor of the condition, so the greedy
    // parse stands.
    expect(parseJson('\\forall x > 2 (\\sin y)')).toBe(
      '["ForAll",["Less",["Multiply",2,["Sin","y"]],"x"],"True"]'
    );
    expect(parseJson('\\forall x > 0 (x^2 + 1)')).toBe(
      '["ForAll",["Less",["Multiply",0,["Add",["Power","x",2],1]],"x"],"True"]'
    );
    // ... while a relation, a set membership, a connective or a predicate
    // application still splits into condition + body.
    expect(parseJson('\\forall x > 0 (x^2 > 0)')).toBe(
      '["ForAll",["Less",0,"x"],["Less",0,["Power","x",2]]]'
    );
    expect(parseJson('\\forall x \\in S (x > 0)')).toBe(
      '["ForAll",["Element","x","S"],["Less",0,"x"]]'
    );
    expect(parseJson('\\forall x > 0 (x > 0 \\land y > 0)')).toBe(
      '["ForAll",["Less",0,"x"],["And",["Less",0,"x"],["Less",0,"y"]]]'
    );
    expect(parseJson('\\forall x > 0 (P(x))')).toBe(
      '["ForAll",["Less",0,"x"],["Predicate","P","x"]]'
    );
  });

  it('should not read a predicate application as the bound variable', () => {
    // `f(x)` opens the CONDITION here: neither the symbol `f` nor the group
    // `(x)` is a bound variable / body pair, since the relation continues past
    // the group. Both the comma and the undelimited-group form of the body
    // give the same shape.
    const forAll = '["ForAll",["Greater",["f","x"],0],["Less",["f","x"],1]]';
    expect(parseJson('\\forall f(x) > 0, f(x) < 1')).toBe(forAll);
    expect(parseJson('\\forall f(x) > 0 (f(x) < 1)')).toBe(forAll);
    expect(parseJson('\\exists f(x) > 0, f(x) < 1')).toBe(
      '["Exists",["Greater",["f","x"],0],["Less",["f","x"],1]]'
    );
    // ... while a bare variable followed by a parenthesized proposition is
    // still a bound variable + body: nothing follows the group.
    expect(parseJson('\\forall x (x > 0)')).toBe(
      '["ForAll","x",["Less",0,"x"]]'
    );
  });

  // Serialization tests
  // The quantifier body is canonicalized (the quantifiers have a `canonical`
  // handler), so a `Greater` body is serialized in its canonical `Less` form.
  it('should serialize ForAll', () => {
    expect(ce.expr(['ForAll', 'x', ['Greater', 'x', 0]]).latex).toBe(
      '\\forall x, 0\\lt x'
    );
  });

  it('should serialize Exists', () => {
    expect(ce.expr(['Exists', 'x', ['Greater', 'x', 0]]).latex).toBe(
      '\\exists x, 0\\lt x'
    );
  });

  it('should serialize ExistsUnique', () => {
    expect(ce.expr(['ExistsUnique', 'x', ['Equal', 'x', 0]]).latex).toBe(
      '\\exists! x, x=0'
    );
  });

  it('should serialize NotForAll', () => {
    expect(ce.expr(['NotForAll', 'x', ['Greater', 'x', 0]]).latex).toBe(
      '\\lnot\\forall x, 0\\lt x'
    );
  });

  it('should serialize NotExists', () => {
    expect(ce.expr(['NotExists', 'x', ['Greater', 'x', 0]]).latex).toBe(
      '\\lnot\\exists x, 0\\lt x'
    );
  });

  // Round-trip tests
  it('should round-trip ForAll expressions', () => {
    const expr1 = ce.parse('\\forall x, x>y');
    const expr2 = ce.parse(expr1.latex);
    expect(expr2.json).toEqual(expr1.json);
  });

  it('should round-trip Exists expressions', () => {
    const expr1 = ce.parse('\\exists x, x>0');
    const expr2 = ce.parse(expr1.latex);
    expect(expr2.json).toEqual(expr1.json);
  });

  it('should round-trip ExistsUnique expressions', () => {
    const expr1 = ce.parse('\\exists! n, n=0');
    const expr2 = ce.parse(expr1.latex);
    expect(expr2.json).toEqual(expr1.json);
  });

  // Round-trip tests for logic operators with comparisons
  it('should round-trip logic expressions with comparisons', () => {
    const tests = [
      'x=1\\lor x=2',
      'x=1\\land y=2',
      'a\\lt1\\lor b\\gt2',
      'p\\implies q',
      'p\\iff q',
      'a\\land b\\lor c',
    ];

    for (const latex of tests) {
      const expr1 = ce.parse(latex);
      const expr2 = ce.parse(expr1.latex);
      expect(expr2.json).toEqual(expr1.json);
    }
  });
});

describe('Kronecker Delta', () => {
  it('should parse with a single symbol', () => {
    expect(ce.parse('\\delta_{n}').json).toMatchInlineSnapshot(`
      [
        KroneckerDelta,
        n,
      ]
    `);
    expect(ce.parse('\\delta_n').json).toMatchInlineSnapshot(`
      [
        KroneckerDelta,
        n,
      ]
    `);
    expect(ce.parse('\\delta_\\alpha').json).toMatchInlineSnapshot(`
      [
        KroneckerDelta,
        alpha,
      ]
    `);
  });

  it('should parse with two symbols', () => {
    expect(ce.parse('\\delta_{nm}').json).toMatchInlineSnapshot(`
      [
        KroneckerDelta,
        n,
        m,
      ]
    `);
    expect(ce.parse('\\delta_{n, m}').json).toMatchInlineSnapshot(`
      [
        KroneckerDelta,
        n,
        m,
      ]
    `);
  });

  // A run of digits with no separator is one index for each digit, as a
  // run of letters is. It was one number: `\delta_{11}` was
  // `KroneckerDelta(11)`, which is 0, and `\delta_{01}` was
  // `KroneckerDelta(1)`.
  it('should read a run of digits as one index for each digit', () => {
    expect(ce.parse('\\delta_{11}').json).toEqual(['KroneckerDelta', 1, 1]);
    expect(ce.parse('\\delta_{01}').json).toEqual(['KroneckerDelta', 0, 1]);
    expect(ce.parse('\\delta_{12}').json).toEqual(['KroneckerDelta', 1, 2]);
    expect(ce.parse('\\delta_{11}').evaluate().json).toBe(1);
    expect(ce.parse('\\delta_{12}').evaluate().json).toBe(0);
  });

  it('should keep the numbers of a run with a separator', () => {
    expect(ce.parse('\\delta_{1,1}').json).toEqual(['KroneckerDelta', 1, 1]);
    expect(ce.parse('\\delta_{10, 2}').json).toEqual(['KroneckerDelta', 10, 2]);
    expect(ce.parse('\\delta_{1}').json).toEqual(['KroneckerDelta', 1]);
  });

  // One index of two or more digits is written in a second group
  // (`\delta_{{11}}`): `\delta_{11}` is two indices.
  it('should round-trip number indices', () => {
    for (const json of [
      ['KroneckerDelta', 1, 1],
      ['KroneckerDelta', 10, 2],
      ['KroneckerDelta', 0, 1],
      ['KroneckerDelta', 11],
      ['KroneckerDelta', 10],
      ['KroneckerDelta', 12],
      ['KroneckerDelta', 1],
    ]) {
      const latex = ce.box(json).latex;
      expect(latex).not.toBe('\\delta_{102}');
      for (const strict of [true, false])
        expect(ce.parse(latex, { strict }).json).toEqual(json);
    }
    expect(ce.box(['KroneckerDelta', 11]).latex).toBe('\\delta_{{11}}');
  });

  // A group of letters and digits with no separator is one index for each
  // letter or digit, in both grammars. In the lenient grammar,
  // `\delta_{n0}` was `KroneckerDelta(n_0)`.
  it('should read a group of letters and digits as one index for each', () => {
    for (const strict of [true, false]) {
      const parse = (s: string) => ce.parse(s, { strict, form: 'raw' }).json;
      expect(parse('\\delta_{n0}')).toEqual(['KroneckerDelta', 'n', 0]);
      expect(parse('\\delta_{i1}')).toEqual(['KroneckerDelta', 'i', 1]);
      expect(parse('\\delta_{0n}')).toEqual(['KroneckerDelta', 0, 'n']);
      expect(parse('\\delta_{n1x}')).toEqual(['KroneckerDelta', 'n', 1, 'x']);
      expect(parse('\\delta_{{11}}')).toEqual(['KroneckerDelta', 11]);
      // A command that is a symbol is one index. In the lenient grammar,
      // `\delta_{\pi1}` was `KroneckerDelta(Pi_1)`.
      expect(parse('\\delta_{\\pi1}')).toEqual(['KroneckerDelta', 'Pi', 1]);
      expect(parse('\\delta_{n\\alpha}')).toEqual([
        'KroneckerDelta',
        'n',
        'alpha',
      ]);
    }
  });

  // In the lenient grammar, a spelled-out Greek name is one index, as its
  // command is. A run split around a name reports `ambiguous-letter-run`.
  // The strict grammar has one index for each letter.
  it('should read a spelled-out Greek name as one index', () => {
    const parse = (s: string, strict: boolean) => {
      const e = ce.parse(s, { strict, form: 'raw', diagnostics: true });
      return {
        json: e.json,
        codes: (e.parseDiagnostics ?? [])
          .filter((d) => d.code.startsWith('ambiguous-'))
          .map((d) => d.code),
      };
    };
    expect(parse('\\delta_{nalpha}', false)).toEqual({
      json: ['KroneckerDelta', 'n', 'alpha'],
      codes: ['ambiguous-letter-run'],
    });
    expect(parse('\\delta_{pi1}', false)).toEqual({
      json: ['KroneckerDelta', 'Pi', 1],
      codes: [],
    });
    expect(parse('\\delta_{alphabeta}', false).json).toEqual([
      'KroneckerDelta',
      'alpha',
      'beta',
    ]);
    expect(parse('\\delta_{nm}', false)).toEqual({
      json: ['KroneckerDelta', 'n', 'm'],
      codes: [],
    });
    expect(parse('\\delta_{pi1}', true).json).toEqual([
      'KroneckerDelta',
      'p',
      'i',
      1,
    ]);
  });

  // A spacing command between two indices is white space, in both
  // grammars. The spacing command was an index: `\delta_{n\,m}` was
  // `KroneckerDelta(n, HorizontalSpacing(3), m)`, and `\delta_{1\,2}` was
  // `KroneckerDelta(12)`.
  it('should skip a spacing command between indices', () => {
    for (const strict of [true, false]) {
      const parse = (s: string) => ce.parse(s, { strict, form: 'raw' }).json;
      for (const latex of [
        '\\delta_{n\\,m}',
        '\\delta_{n\\;m}',
        '\\delta_{n\\:m}',
        '\\delta_{n\\!m}',
        '\\delta_{n\\quad m}',
        '\\delta_{n\\qquad m}',
        '\\delta_{n~m}',
        '\\delta_{n\\ m}',
        '\\delta_{n m}',
        '\\delta_{n\\hspace{1em}m}',
        '\\delta_{\\,n\\,m\\,}',
        '\\delta_{n,\\,m}',
        '\\delta_{n\\, ,\\, m}',
      ])
        expect(parse(latex)).toEqual(['KroneckerDelta', 'n', 'm']);
      expect(parse('\\delta_{\\alpha\\,\\beta}')).toEqual([
        'KroneckerDelta',
        'alpha',
        'beta',
      ]);
      expect(parse('\\delta_{1\\,2}')).toEqual(['KroneckerDelta', 1, 2]);
      expect(parse('\\delta_{n\\,}')).toEqual(['KroneckerDelta', 'n']);
      expect(parse('\\delta_{\\,n}')).toEqual(['KroneckerDelta', 'n']);
      expect(parse('\\delta_{n\\,m}^2')).toEqual([
        'Power',
        ['KroneckerDelta', 'n', 'm'],
        2,
      ]);
      expect(ce.parse('\\delta_{n\\,m}', { strict }).latex).toBe(
        '\\delta_{nm}'
      );
    }
  });

  // A spacing command separates two indices also when an index is an
  // expression. In other subscripts, a spacing command between two operands
  // is an implicit product: `\delta_{n+1\,m}` was `KroneckerDelta(n + 1·m)`.
  it('should split the indices at a spacing command when an index is an expression', () => {
    for (const strict of [true, false]) {
      const parse = (s: string) => ce.parse(s, { strict, form: 'raw' }).json;
      for (const latex of [
        '\\delta_{n+1\\,m}',
        '\\delta_{n+1\\;m}',
        '\\delta_{n+1\\:m}',
        '\\delta_{n+1\\!m}',
        '\\delta_{n+1\\quad m}',
        '\\delta_{n+1\\qquad m}',
        '\\delta_{n+1\\hspace{1em}m}',
        '\\delta_{n+1\\, m}',
        '\\delta_{n+1\\,\\,m}',
        '\\delta_{\\,n+1\\,m\\,}',
        '\\delta_{n+1\\, ,\\, m}',
        '\\delta_{n+1\\,;\\,m}',
      ])
        expect(parse(latex)).toEqual(['KroneckerDelta', ['Add', 'n', 1], 'm']);
      expect(parse('\\delta_{n+1\\,m+2}')).toEqual([
        'KroneckerDelta',
        ['Add', 'n', 1],
        ['Add', 'm', 2],
      ]);
      expect(parse('\\delta_{i\\,j\\,k}')).toEqual([
        'KroneckerDelta',
        'i',
        'j',
        'k',
      ]);
      expect(parse('\\delta_{n-1\\,m}')).toEqual([
        'KroneckerDelta',
        ['Subtract', 'n', 1],
        'm',
      ]);
      expect(parse('\\delta_{a\\,-b}')).toEqual([
        'KroneckerDelta',
        'a',
        ['Negate', 'b'],
      ]);
      // A separator between two other indices still separates them.
      expect(parse('\\delta_{n+1, m\\,k}')).toEqual([
        'KroneckerDelta',
        ['Add', 'n', 1],
        'm',
        'k',
      ]);
      // A spacing command in a nested group or in parentheses does not
      // split the subscript.
      expect(parse('\\delta_{\\frac{a\\,b}{2}\\,c}')).toEqual([
        'KroneckerDelta',
        [
          'Divide',
          ['InvisibleOperator', 'a', ['HorizontalSpacing', 3], 'b'],
          2,
        ],
        'c',
      ]);
      expect(parse('\\delta_{(a\\,b)\\,c}')).toEqual([
        'KroneckerDelta',
        [
          'Delimiter',
          ['InvisibleOperator', 'a', ['HorizontalSpacing', 3], 'b'],
        ],
        'c',
      ]);
      expect(parse('\\delta_{n+1\\,m}^2')).toEqual([
        'Power',
        ['KroneckerDelta', ['Add', 'n', 1], 'm'],
        2,
      ]);
      // Subscripts without a spacing command keep their reading.
      expect(parse('\\delta_{ij}')).toEqual(['KroneckerDelta', 'i', 'j']);
      expect(parse('\\delta_{n m}')).toEqual(['KroneckerDelta', 'n', 'm']);
      expect(parse('\\delta_{1,2}')).toEqual(['KroneckerDelta', 1, 2]);
      expect(parse('\\delta_{n+1}')).toEqual([
        'KroneckerDelta',
        ['Add', 'n', 1],
      ]);
      // The subscript of a symbol other than `\delta` is not split.
      expect(parse('x_{n+1\\,m}')).toEqual([
        'Subscript',
        'x',
        ['Add', 'n', ['InvisibleOperator', 1, 'm']],
      ]);
    }
    expect(ce.parse('\\delta_{n+1\\,m}').json).toEqual([
      'KroneckerDelta',
      ['Add', 'n', 1],
      'm',
    ]);
    // A new engine: a symbol of the shared engine can have the type boolean
    // from a test above.
    const engine = new ComputeEngine();
    expect(engine.parse('\\delta_{x+1\\,x+1}').evaluate().json).toBe(1);
    expect(engine.parse('\\delta_{x+1\\,x}').evaluate().json).toBe(0);
  });

  // A spacing command between two digits separates two indices. Elsewhere,
  // `\,` between two digits is a digit group separator: `1\,000` is 1000.
  // These were `KroneckerDelta(n + 12)`, `KroneckerDelta(1, 23)` and
  // `KroneckerDelta(1.52)`.
  it('should split the indices at a spacing command between two digits', () => {
    for (const strict of [true, false]) {
      const parse = (s: string) => ce.parse(s, { strict, form: 'raw' }).json;
      expect(parse('\\delta_{n+1\\,2}')).toEqual([
        'KroneckerDelta',
        ['Add', 'n', 1],
        2,
      ]);
      expect(parse('\\delta_{1,2\\,3}')).toEqual(['KroneckerDelta', 1, 2, 3]);
      expect(parse('\\delta_{1.5\\,2}')).toEqual(['KroneckerDelta', 1.5, 2]);
      expect(parse('\\delta_{1\\,2.5}')).toEqual(['KroneckerDelta', 1, 2.5]);
      expect(parse('\\delta_{n+1 \\,2}')).toEqual([
        'KroneckerDelta',
        ['Add', 'n', 1],
        2,
      ]);
      expect(parse('\\delta_{n+1\\quad 2}')).toEqual([
        'KroneckerDelta',
        ['Add', 'n', 1],
        2,
      ]);
      // A spacing command before the decimal separator separates two
      // indices too.
      expect(parse('\\delta_{n+1\\,.5}')).toEqual([
        'KroneckerDelta',
        ['Add', 'n', 1],
        0.5,
      ]);
      // A spacing command in a nested group is a digit group separator.
      expect(parse('\\delta_{\\frac{1\\,000}{2}\\,3}')).toEqual([
        'KroneckerDelta',
        ['Divide', 1000, 2],
        3,
      ]);
      // A `\delta` in a subscript of a `\delta` splits its own subscript.
      expect(parse('\\delta_{\\delta_{n+1\\,2}\\,3}')).toEqual([
        'KroneckerDelta',
        ['KroneckerDelta', ['Add', 'n', 1], 2],
        3,
      ]);
      // Outside the subscript of `\delta`, `\,` between two digits is
      // still a digit group separator.
      expect(parse('1\\,000')).toEqual(1000);
      expect(parse('1\\,000\\,000')).toEqual(1000000);
      expect(parse('1.234\\,5')).toEqual(1.2345);
      expect(parse('x_{1\\,000}')).toEqual(['Subscript', 'x', 1000]);
      expect(parse('\\delta_{n+1}+1\\,000')).toEqual([
        'Add',
        ['KroneckerDelta', ['Add', 'n', 1]],
        1000,
      ]);
    }
  });

  // An index that is not a symbol is serialized with a comma between the
  // indices, so the LaTeX reads back as the same indices.
  it('should round trip indices that are expressions', () => {
    const jsons: MathJsonExpression[] = [
      ['KroneckerDelta', ['Add', 'n', 1], 'm'],
      ['KroneckerDelta', ['Add', 'n', 1], ['Add', 'm', 2]],
      ['KroneckerDelta', ['Subtract', 'n', 1], 'm'],
    ];
    for (const json of jsons) {
      const expr = ce.box(json);
      for (const strict of [true, false])
        expect(ce.parse(expr.latex, { strict }).json).toEqual(expr.json);
    }
    const parsed = ce.parse('\\delta_{n+1\\,m}');
    expect(parsed.latex).toBe('\\delta_{n+1, m}');
    expect(ce.parse(parsed.latex).json).toEqual(parsed.json);
  });

  // All the indices of a group with separators are arguments. With three
  // or more indices, the indices were one `Tuple` argument: `\delta_{1,1,1}`
  // was `KroneckerDelta(Tuple(1, 1, 1))`, which is 0.
  it('should read three indices with separators', () => {
    expect(ce.parse('\\delta_{a, b, c}', { form: 'raw' }).json).toEqual([
      'KroneckerDelta',
      'a',
      'b',
      'c',
    ]);
    expect(ce.parse('\\delta_{1,1,1}').evaluate().json).toBe(1);
    expect(ce.parse('\\delta_{1,1,2}').evaluate().json).toBe(0);
    const json = ['KroneckerDelta', 1, 'x', 2];
    const latex = ce.box(json).latex;
    expect(latex).toBe('\\delta_{1, x, 2}');
    for (const strict of [true, false])
      expect(ce.parse(latex, { strict }).json).toEqual(json);
  });

  // The number 0 is an index, as 1 is. `\delta_0` was the symbol `delta_0`.
  it('should read the index 0', () => {
    expect(ce.parse('\\delta_0').json).toEqual(['KroneckerDelta', 0]);
    expect(ce.parse('\\delta_0^2').json).toEqual([
      'Power',
      ['KroneckerDelta', 0],
      2,
    ]);
  });

  // In the lenient grammar, an unbraced run of digits is the whole
  // subscript, as `x_11` is `x_{11}`. It was one digit: `\delta_11` was
  // `KroneckerDelta(1)·1`. The strict grammar reads one token, as TeX does.
  it('should read an unbraced run of digits in the lenient grammar', () => {
    const lenient = (s: string) => ce.parse(s, { strict: false }).json;
    expect(lenient('\\delta_11')).toEqual(['KroneckerDelta', 1, 1]);
    expect(lenient('\\delta_01')).toEqual(['KroneckerDelta', 0, 1]);
    expect(lenient('\\delta_1')).toEqual(['KroneckerDelta', 1]);
    expect(ce.parse('\\delta_11', { form: 'raw' }).json).toEqual([
      'InvisibleOperator',
      ['KroneckerDelta', 1],
      1,
    ]);
  });
});

describe('Iverson Bracket', () => {
  it('should parse with brackets', () => {
    expect(ce.parse('[a = b]').json).toMatchInlineSnapshot(`
      [
        Boole,
        [
          Equal,
          a,
          b,
        ],
      ]
    `);
    expect(ce.parse('\\left\\lbrack a < b \\right\\rbrack').json)
      .toMatchInlineSnapshot(`
      [
        Boole,
        [
          Less,
          a,
          b,
        ],
      ]
    `);
  });

  // Also \llbracket (U+27E6)...\rrbracket (U+27E7)
  it('should parse with double brackets', () => {
    expect(ce.parse('\\llbracket a=b\\rrbracket').json).toMatchInlineSnapshot(`
      [
        Boole,
        [
          Equal,
          a,
          b,
        ],
      ]
    `);
  });
});

describe('Predicate', () => {
  // Serialization tests
  it('should serialize Predicate with one argument', () => {
    expect(ce.expr(['Predicate', 'P', 'x']).latex).toBe('P(x)');
  });

  it('should serialize Predicate with multiple arguments', () => {
    expect(ce.expr(['Predicate', 'Q', 'a', 'b']).latex).toBe('Q(a, b)');
    expect(ce.expr(['Predicate', 'R', 'x', 'y', 'z']).latex).toBe('R(x, y, z)');
  });

  // Round-trip tests: parse -> serialize -> parse should give same result
  it('should round-trip predicates inside ForAll', () => {
    const expr1 = ce.parse('\\forall x, P(x)');
    // Verify it contains Predicate
    expect(expr1.json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Predicate,
          P,
          x,
        ],
      ]
    `);
    // Serialize and re-parse
    const latex = expr1.latex;
    const expr2 = ce.parse(latex);
    expect(expr2.json).toEqual(expr1.json);
  });

  it('should round-trip predicates inside Exists', () => {
    const expr1 = ce.parse('\\exists x, Q(x, y)');
    expect(expr1.json).toMatchInlineSnapshot(`
      [
        Exists,
        x,
        [
          Predicate,
          Q,
          x,
          y,
        ],
      ]
    `);
    const expr2 = ce.parse(expr1.latex);
    expect(expr2.json).toEqual(expr1.json);
  });

  it('should round-trip nested quantifiers with predicates', () => {
    const expr1 = ce.parse('\\forall x, \\exists y, R(x, y)');
    expect(expr1.json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Exists,
          y,
          [
            Predicate,
            R,
            x,
            y,
          ],
        ],
      ]
    `);
    const expr2 = ce.parse(expr1.latex);
    expect(expr2.json).toEqual(expr1.json);
  });

  // Type inference tests
  it('should infer boolean type for Predicate', () => {
    const pred = ce.expr(['Predicate', 'P', 'x']);
    expect(pred.type.toString()).toBe('boolean');
  });

  it('should allow Predicate in boolean contexts', () => {
    // Predicate should work as argument to And, Or, Not, etc.
    const expr1 = ce.expr([
      'And',
      ['Predicate', 'P', 'x'],
      ['Predicate', 'Q', 'x'],
    ]);
    expect(expr1.type.toString()).toBe('boolean');

    const expr2 = ce.expr(['Not', ['Predicate', 'P', 'x']]);
    expect(expr2.type.toString()).toBe('boolean');

    const expr3 = ce.expr([
      'Implies',
      ['Predicate', 'P', 'x'],
      ['Predicate', 'Q', 'x'],
    ]);
    expect(expr3.type.toString()).toBe('boolean');
  });

  // D(f, x) parses as the derivative function outside quantifier scope,
  // but as a Predicate inside one.
  it('should parse D(f, x) as the derivative outside quantifier scope', () => {
    // Outside quantifier scope - D is the derivative library function
    expect(ce.parse('D(f, x)').json).toMatchInlineSnapshot(`
      [
        D,
        [
          f,
          x,
        ],
        x,
      ]
    `);

    // Inside quantifier scope - D is treated as a Predicate
    expect(ce.parse('\\forall x, D(x)').json).toMatchInlineSnapshot(`
      [
        ForAll,
        x,
        [
          Predicate,
          D,
          x,
        ],
      ]
    `);
  });

  // Predicates outside quantifier scope should be regular function applications
  it('should parse predicates outside quantifier scope as function applications', () => {
    // P(x) outside quantifier scope is a regular function application
    expect(ce.parse('P(x)').json).toMatchInlineSnapshot(`
      [
        P,
        x,
      ]
    `);
    expect(ce.parse('Q(a, b)').json).toMatchInlineSnapshot(`
      [
        Q,
        a,
        b,
      ]
    `);
  });
});

describe('Single-letter library functions', () => {
  // N is the library function for numeric evaluation. Outside a quantifier
  // scope, N(x) in LaTeX parses as that function so it evaluates numerically.
  it('should parse N(x) as the numeric evaluation function', () => {
    const expr = ce.parse('N(\\pi)');
    expect(expr.json).toMatchInlineSnapshot(`
      [
        N,
        Pi,
      ]
    `);
    expect(expr.evaluate().re).toBeCloseTo(Math.PI, 10);
  });

  it('should allow N function via MathJSON', () => {
    // N function can be constructed directly in MathJSON
    const expr = ce.expr(['N', 'Pi']);
    expect(expr.operator).toBe('N');
    expect(expr.op1?.symbol).toBe('Pi');

    // Direct .N() on Pi gives numeric value (preferred way to get numeric values)
    const piNumeric = ce.expr('Pi').N();
    expect(piNumeric.numericValue).not.toBeNull();
  });

  // e and i are constants, not functions
  it('should parse e as Euler constant', () => {
    expect(ce.parse('e').json).toMatchInlineSnapshot(`ExponentialE`);
  });

  it('should parse i as imaginary unit', () => {
    // i is canonicalized to Complex representation
    expect(ce.parse('i').json).toMatchInlineSnapshot(`
      [
        Complex,
        0,
        1,
      ]
    `);
  });
});
