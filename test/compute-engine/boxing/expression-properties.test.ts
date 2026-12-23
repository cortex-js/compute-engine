import { ComputeEngine } from '../../../src/compute-engine';
import { engine } from '../../utils';

describe('IS_CONSTANT', () => {
  it('should return true for number literals', () => {
    const expression = engine.parse('5');
    expect(expression.isConstant).toBe(true);
  });

  it('should return true for string literals', () => {
    const expression = engine.parse('\\text{"hello"}');
    expect(expression.isConstant).toBe(true);
  });

  it('should return true for boolean literals', () => {
    const expression = engine.parse('\\operatorname{True}');
    expect(expression.isConstant).toBe(true);
  });

  it('should return true for constant expressions', () => {
    const expression = engine.parse('5 + 3');
    expect(expression.isConstant).toBe(true);
  });

  it('should return false for constant symbols', () => {
    const expression = engine.parse('\\pi');
    expect(expression.isConstant).toBe(true);
  });

  it('should return false for non-constant symbols', () => {
    const expression = engine.parse('x');
    expect(expression.isConstant).toBe(false);
  });

  it('should return false for non-constant expressions', () => {
    const expression = engine.parse('x + 3');
    expect(expression.isConstant).toBe(false);
  });

  it('should return true for constant expressions with function calls', () => {
    const expression = engine.parse('\\sqrt{17}');
    expect(expression.isConstant).toBe(true);
  });

  it('should return false for non-constant expressions with non-pure function calls', () => {
    const expression = engine.expr(['Hold', ['Random', 1, 10]]);
    expect(expression.isConstant).toBe(false);
  });

  it('should return false for non-constant expressions with non-pure  function calls', () => {
    const expression = engine.expr(['Hold', ['Add', ['Random', 1, 10], 1]]);
    expect(expression.isConstant).toBe(false);
  });
});

describe('IS_ZERO', () => {
  it('should return true for number literals equal to 0', () => {
    const expression = engine.parse('0');
    expect(expression.is(0)).toBe(true);
  });

  it('should return false for number literals not equal to 0', () => {
    const expression = engine.parse('5');
    expect(expression.is(0)).toBe(false);
  });

  it('should return false for constant symbols not equal to 0', () => {
    const expression = engine.parse('\\pi');
    expect(expression.is(0)).toBe(false);
  });

  it('should return false for constant expressions not equal to 0', () => {
    const expression = engine.parse('5 + 3');
    expect(expression.is(0)).toBe(false);
  });

  it('should return false for constant symbols not equal to 0', () => {
    const expression = engine.parse('\\pi');
    expect(expression.is(0)).toBe(false);
  });

  it('should return undefined for non-constant symbols', () => {
    const expression = engine.parse('x');
    expect(expression.isEqual(0)).toBeUndefined();
  });

  it('is undefined for non-constant expressions not identically zero', () => {
    // `x + 3` is satisfiably zero (assume(x = -3)): under the
    // truth-under-constraints contract (D9) the answer is indeterminate,
    // consistent with the adjacent non-constant cases above.
    const expression = engine.parse('x + 3');
    expect(expression.isEqual(0)).toBeUndefined();
  });

  it('should return false for constant expressions with function calls', () => {
    const expression = engine.parse('\\cos{\\pi}');
    expect(expression.isEqual(0)).toBe(false);
  });

  it('should return true for cos(pi/2)', () => {
    const expression = engine.parse('\\cos{\\pi/2}');
    expect(expression.isEqual(0)).toBe(true);
  });

  it('should return false for held expressions that are not structurally equal', () => {
    const expression = engine.expr(['Hold', ['Add', 2, 3]]);
    expect(expression.isEqual(5)).toBe(false);
  });

  it('should return true for held expressions that are structurally equal', () => {
    const expression = engine.expr(['Hold', ['Add', 2, 3]]);
    expect(expression.isEqual(engine.expr(['Hold', ['Add', 2, 3]]))).toBe(true);
  });
});

describe('IS_NOT_ZERO', () => {
  it('should return true for number literals equal to 0', () => {
    const expression = engine.parse('0');
    expect(expression.isEqual(0)).toBe(true);
  });

  it('should return false for constant symbols not equal to 0', () => {
    const expression = engine.parse('\\pi');
    expect(expression.isEqual(0)).toBe(false);
  });

  it('should return false for number literals not equal to 0', () => {
    const expression = engine.parse('5');
    expect(expression.isEqual(0)).toBe(false);
  });

  it('should return false for constant expressions not equal to 0', () => {
    const expression = engine.parse('5 + 3');
    expect(expression.isEqual(0)).toBe(false);
  });

  it('should return false for constant symbols not equal to 0', () => {
    const expression = engine.parse('\\pi');
    expect(expression.isEqual(0)).toBe(false);
  });

  it('should return undefined for non-constant symbols', () => {
    const expression = engine.parse('x');
    expect(expression.isEqual(0)).toBeUndefined();
  });

  it('is undefined for non-constant expressions not identically zero', () => {
    // `x + 3` is satisfiably zero (assume(x = -3)): under the
    // truth-under-constraints contract (D9) the answer is indeterminate,
    // consistent with the adjacent non-constant cases above.
    const expression = engine.parse('x + 3');
    expect(expression.isEqual(0)).toBeUndefined();
  });

  it('should return true for constant expressions with function calls', () => {
    const expression = engine.parse('\\cos{\\pi}');
    expect(expression.isEqual(0)).toBe(false);
  });
});

describe('IS_POSITIVE', () => {
  it('should return true for number literals greater than 0', () => {
    const expression = engine.parse('5');
    expect(expression.isPositive).toBe(true);
  });

  it('should return false for number literals less than 0', () => {
    const expression = engine.parse('-5');
    expect(expression.isPositive).toBe(false);
  });

  it('should return false for number literals equal to 0', () => {
    const expression = engine.parse('0');
    expect(expression.isPositive).toBe(false);
  });

  it('should return true for constant symbols greater than 0', () => {
    const expression = engine.parse('\\pi');
    expect(expression.isPositive).toBe(true);
  });

  it('should return false for constant symbols less than 0', () => {
    const expression = engine.parse('-\\pi');
    expect(expression.isPositive).toBe(false);
  });

  it('should return undefined for non-constant symbols', () => {
    const expression = engine.parse('x');
    expect(expression.isPositive).toBeUndefined();
  });

  it('should return true for positive constant expressions', () => {
    const expression = engine.parse('\\pi + 3');
    expect(expression.isPositive).toBe(true);
  });

  it('should return undefined for non-constant expressions', () => {
    const expression = engine.parse('x + 3');
    expect(expression.isPositive).toBeUndefined();
  });

  it('should return true for a trig function of an exact positive special angle', () => {
    // cos(π/3) = 1/2
    const expression = engine.parse('\\cos{\\pi/3}');
    expect(expression.isPositive).toBe(true);
  });

  // The sign of a trig function of an exact rational multiple of π is read
  // from the quadrant of the angle. Each expected sign was checked against
  // the value of `.N()`.
  it.each([
    ['\\cos(2\\pi/3)', 'negative'], // -1/2
    ['\\cos(-\\pi/3)', 'positive'], // 1/2
    ['\\sin(\\pi/6)', 'positive'], // 1/2
    ['\\sin(7\\pi/6)', 'negative'], // -1/2
    ['\\sin(-5\\pi/4)', 'positive'], // √2/2
    ['\\sin(\\pi/3 + 2\\pi)', 'positive'], // √3/2
    ['\\tan(3\\pi/4)', 'negative'], // -1
    ['\\sec(2\\pi/3)', 'negative'], // -2
    ['\\csc(-\\pi/6)', 'negative'], // -2
    ['\\sin(\\pi)', 'zero'],
    ['\\cos(\\pi/2)', 'zero'],
  ])('sign of %s is %s', (latex, sign) => {
    const expression = engine.parse(latex);
    expect(expression.sgn).toBe(sign);
    expect(expression.isPositive).toBe(sign === 'positive');
  });

  it.each([
    // A pole has no sign
    '\\tan(\\pi/2)',
    '\\cot(\\pi)',
    // An angle that is not exactly a rational multiple of π
    '\\cos(\\pi/3 + 10^{-30})',
    '\\cos(x)',
  ])('sign of %s is unknown', (latex) => {
    const expression = engine.parse(latex);
    expect(expression.sgn).toBeUndefined();
    expect(expression.isPositive).toBeUndefined();
  });

  it('should return undefined for non-constant expressions with non-pure function calls', () => {
    const expression = engine.expr(['Hold', ['Random', 1, 10]]);
    expect(expression.isPositive).toBeUndefined();
  });

  it('should return undefined for non-constant expressions with non-pure function calls that only returns positive values', () => {
    const expression = engine.expr(['Hold', ['Add', ['Random', 1, 10], 1]]);
    expect(expression.isPositive).toBeUndefined();
  });
});

describe('UNKNOWNS', () => {
  it('should return free variables for simple expressions', () => {
    expect(engine.parse('x + y').unknowns).toEqual(['x', 'y']);
  });

  it('should not include constants', () => {
    expect(engine.parse('\\pi + x').unknowns).toEqual(['x']);
  });

  it('should not include summation index variable', () => {
    // Sum_{k=0}^{10} k*x  — k is bound, x is free
    const expr = engine.parse('\\sum_{k=0}^{10} k \\cdot x');
    const unknowns = expr.unknowns;
    expect(unknowns).not.toContain('k');
    expect(unknowns).toContain('x');
  });

  it('should not include product index variable', () => {
    // Product_{i=1}^{5} (x + i)  — i is bound, x is free
    const expr = engine.parse('\\prod_{i=1}^{5} (x + i)');
    const unknowns = expr.unknowns;
    expect(unknowns).not.toContain('i');
    expect(unknowns).toContain('x');
  });

  it('should handle nested scoped functions', () => {
    // Sum_{k=0}^{5} Sum_{j=0}^{k} (x + j)
    const expr = engine.parse('\\sum_{k=0}^{5} \\sum_{j=0}^{k} (x + j)');
    const unknowns = expr.unknowns;
    expect(unknowns).not.toContain('k');
    expect(unknowns).not.toContain('j');
    expect(unknowns).toContain('x');
  });

  it('should return empty for fully constant sum', () => {
    const expr = engine.parse('\\sum_{k=1}^{10} k^2');
    expect(expr.unknowns).toEqual([]);
  });

  it('should include symbolic upper bound as unknown', () => {
    // Sum_{k=0}^{M} k*x  — k is bound, M and x are free
    const expr = engine.parse('\\sum_{k=0}^{M} k \\cdot x');
    const unknowns = expr.unknowns;
    expect(unknowns).not.toContain('k');
    expect(unknowns).toContain('M');
    expect(unknowns).toContain('x');
  });

  // CE-4109
  it('should not list the absent values `Missing` and `Nothing`', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Add', 'x', 'Missing']).unknowns).toEqual(['x']);
    expect(ce.box(['List', 1, 'Missing']).unknowns).toEqual([]);
    expect(ce.box(['List', 1, 'Nothing']).unknowns).toEqual([]);
    expect(ce.box(['Add', 'x', 'Missing']).freeVariables).toEqual(['x']);
    expect(ce.box(['List', 1, 'Missing']).freeVariables).toEqual([]);
    // An unbound occurrence
    const raw = ce.box(['Add', 'x', 'Missing'], { form: 'raw' });
    expect(raw.unknowns).toEqual(['x']);
  });

  it('should list a user variable named `Missing`', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Missing', 'real');
    const expr = ce.box(['Add', 'x', 'Missing']);
    expect(expr.unknowns).toEqual(['Missing', 'x']);
    ce.popScope();
  });

  it('should fold a closed expression that holds `Missing`', () => {
    const ce = new ComputeEngine();
    const length = ce.box(['Length', ['List', 1, 'Missing']]);
    expect(length.simplify().json).toEqual(2);
    const index = ce.box(['IndexOf', ['List', 1, 'Missing'], 'Missing']);
    expect(index.simplify().json).toEqual(2);
    expect(index.evaluate().json).toEqual(2);
  });
});

describe('FREE_VARIABLES', () => {
  it('should return same result as unknowns', () => {
    const expr = engine.parse('x + y');
    expect(expr.freeVariables).toEqual(expr.unknowns);
  });

  it('should not include constants', () => {
    expect(engine.parse('\\pi + x').freeVariables).toEqual(['x']);
  });

  it('should not include summation index variable', () => {
    const expr = engine.parse('\\sum_{k=0}^{10} k \\cdot x');
    expect(expr.freeVariables).not.toContain('k');
    expect(expr.freeVariables).toContain('x');
  });

  it('should include symbolic upper bound', () => {
    const expr = engine.parse('\\sum_{k=0}^{M} k \\cdot x');
    expect(expr.freeVariables).not.toContain('k');
    expect(expr.freeVariables).toContain('M');
    expect(expr.freeVariables).toContain('x');
  });

  it('should return empty for constant expression', () => {
    expect(engine.parse('5 + 3').freeVariables).toEqual([]);
  });
});

describe('SCOPED_UNKNOWNS', () => {
  it('Block: an assignment to a name that no scope declares makes no local', () => {
    // The assignment is an error, and `y` is not a local of the block.
    const block = engine.expr(['Block', ['Assign', 'y', 5], ['Add', 'x', 'y']]);
    expect(block.isValid).toBe(false);
    expect(JSON.stringify(block.json)).toContain(
      'assignment-to-undeclared-variable'
    );
    expect(block.unknowns).toContain('x');
    expect(block.unknowns).toContain('y');
  });

  it('Block: should exclude locally declared variables', () => {
    const block = engine.expr([
      'Block',
      ['Declare', 'z', 'integer', 0],
      ['Add', 'x', 'z'],
    ]);
    expect(block.unknowns).toContain('x');
    expect(block.unknowns).not.toContain('z');
  });

  it('Block: the type of a declaration is not a name of the block', () => {
    const block = engine.expr([
      'Block',
      ['Declare', 't', 'real', 1],
      ['Add', 't', 1],
    ]);
    expect(block.unknowns).toEqual([]);
    expect(block.symbols).toEqual(['t']);
    expect(block.references).toEqual([]);
    expect(
      engine.expr(['Block', ['Declare', 't', 'integer', 1], 't']).unknowns
    ).toEqual([]);
    // A symbol in the value is still read.
    const reads = engine.expr([
      'Block',
      ['Declare', 't', 'real', 'x'],
      ['Add', 't', 1],
    ]);
    expect(reads.unknowns).toEqual(['x']);
    expect(reads.symbols).toEqual(['t', 'x']);
    // The type of a destructuring declaration.
    expect(
      engine.expr([
        'Block',
        ['Declare', ['Tuple', 'p', 'q'], 'any', ['Tuple', 1, 2]],
        ['Add', 'p', 'q'],
      ]).unknowns
    ).toEqual([]);
    // The `type` entry of an attributes dictionary.
    const attributes = engine.expr([
      'Block',
      [
        'Declare',
        't',
        [
          'Dictionary',
          ['KeyValuePair', "'type'", 'real'],
          ['KeyValuePair', "'value'", 'y'],
        ],
      ],
      ['Add', 't', 1],
    ]);
    expect(attributes.unknowns).toEqual(['y']);
    expect(attributes.symbols).toEqual(['t', 'y']);
    expect(attributes.references).toEqual(['y']);
    // A dictionary value before the attributes is a value: its `type` entry
    // is read. The `type` entry of the attributes is not.
    const valueThenAttributes = engine.expr([
      'Block',
      [
        'Declare',
        't',
        "'unknown'",
        ['Dictionary', ['KeyValuePair', "'type'", 'u']],
        ['Dictionary', ['KeyValuePair', "'type'", 'w']],
      ],
      't',
    ]);
    expect(valueThenAttributes.symbols).toEqual(['t', 'u']);
  });

  it('Block: should exclude a function the block defines', () => {
    // `f` is defined by the block (the Epsil `f(x) = x + 1`); `z` is free.
    const block = engine.expr([
      'Block',
      ['DefineFunction', 'f', ['Function', ['Add', 'x', 1], 'x']],
      ['f', 'z'],
    ]);
    expect(block.unknowns).toEqual(['z']);
    expect(block.defines).toContain('f');
  });

  it('Block: should exclude the names of a destructuring declaration with a value', () => {
    // `a` and `b` are block locals; `x`, read in the value, is free.
    const block = engine.expr([
      'Block',
      ['Declare', ['Tuple', 'a', 'b'], "'unknown'", ['Tuple', 'x', 2]],
      ['Add', 'a', 'b'],
    ]);
    expect(block.unknowns).toEqual(['x']);
    expect(
      engine.expr([
        'Block',
        ['Declare', ['Tuple', 'a', 'b'], "'unknown'", ['Tuple', 1, 2]],
        ['Add', 'a', 'b'],
      ]).unknowns
    ).toEqual([]);
  });

  it('Block: should exclude every leaf of a nested destructuring pattern', () => {
    const json = [
      'Block',
      [
        'Declare',
        ['Tuple', 'a', ['Tuple', 'b', 'c']],
        "'unknown'",
        ['Tuple', 1, ['Tuple', 2, 3]],
      ],
      ['Add', 'a', 'b', 'c', 'y'],
    ] as const;
    expect(engine.expr(json).unknowns).toEqual(['y']);
    expect(engine.box(json, { form: 'raw' }).unknowns).toEqual(['y']);
  });

  it('Block: the `_` position of a destructuring pattern is not a free variable', () => {
    const block = engine.expr([
      'Block',
      ['Declare', ['Tuple', 'q', '_'], "'unknown'", ['Tuple', 'v', 2]],
      ['Add', 'q', 1],
    ]);
    expect(block.unknowns).toEqual(['v']);
    expect(block.references).toEqual(['v']);
  });

  it('Block: should exclude the names of a destructuring declaration', () => {
    const block = engine.expr([
      'Block',
      [
        'Declare',
        ['Tuple', 'p', 'q'],
        ['Dictionary', ['KeyValuePair', { sym: 'value' }, ['Tuple', 3, 'w']]],
      ],
      ['Add', 'p', 'q'],
    ]);
    expect(block.unknowns).toEqual(['w']);
  });

  it('Block: should exclude the names of a statement wrapped in Typed', () => {
    // The last statement of the body of a function literal with a return
    // type is `Typed(statement, type)`; its targets are still locals.
    const block = engine.expr([
      'Block',
      [
        'Typed',
        ['Declare', ['Tuple', 'm', 'n'], "'unknown'", ['Tuple', 'u', 2]],
        "'tuple'",
      ],
    ]);
    expect(block.unknowns).toEqual(['u']);
  });

  it('Block: an assigned name that a statement reads before the first write is free', () => {
    // `a` is declared outside the block, so the block makes no local for it:
    // `Assign(a, a + 1)` reads the outer `a`, and the value of the block
    // depends on it.
    const ce = new ComputeEngine();
    ce.declare('a', 'real');
    const cases = [
      ['Block', ['Assign', 'a', ['Add', 'a', 1]], 'a'],
      [
        'Block',
        ['Assign', ['Tuple', 'a', 'b'], ['Tuple', ['Add', 'a', 1], 2]],
        'a',
      ],
      ['Block', ['Typed', ['Assign', 'a', ['Add', 'a', 1]], "'real'"]],
      // A read in an earlier statement.
      [
        'Block',
        ['Declare', 'q', "'unknown'", ['Multiply', 2, 'a']],
        ['Assign', 'a', 1],
        ['Add', 'a', 'q'],
      ],
    ] as const;
    for (const json of cases) {
      expect(ce.box(json).unknowns).toEqual(['a']);
      expect(ce.box(json, { form: 'raw' }).unknowns).toEqual(['a']);
    }
    // No read before the first write: `a` is not free, and a read after
    // the first write does not make it free.
    expect(
      ce.box([
        'Block',
        ['Assign', 'a', 1],
        ['Assign', 'a', ['Add', 'a', 1]],
        ['Add', 'a', 'x'],
      ]).unknowns
    ).toEqual(['x']);
    // A name that a `Declare` introduces is a local in every statement.
    expect(
      ce.box([
        'Block',
        ['Declare', 'c', "'integer'", 0],
        ['Assign', 'c', ['Add', 'c', 1]],
        'c',
      ]).unknowns
    ).toEqual([]);
  });

  it('Block: a local that a function literal reads before its first write is not free', () => {
    // `c` is a local of the block, and the function `g` reads that local
    // when it is called, after the declaration of `c`.
    const ce = new ComputeEngine();
    const block = ce.box([
      'Block',
      ['Declare', 'g', "'unknown'", ['Function', ['Add', 'x', 'c'], 'x']],
      ['Declare', 'c', "'unknown'", 2],
      ['g', 1],
    ]);
    expect(block.unknowns).toEqual([]);
    expect(block.evaluate().json).toEqual(3);
  });

  it('Block: a recursive function literal does not reference its own name', () => {
    const ce = new ComputeEngine();
    const json = [
      'Block',
      [
        'Declare',
        'fact',
        "'unknown'",
        [
          'Function',
          [
            'If',
            ['LessEqual', 'n', 1],
            1,
            ['Multiply', 'n', ['fact', ['Subtract', 'n', 1]]],
          ],
          'n',
        ],
      ],
      ['fact', 5],
    ] as const;
    for (const block of [ce.box(json), ce.box(json, { form: 'raw' })]) {
      expect(block.unknowns).toEqual([]);
      expect(block.referencedFunctions).toEqual([]);
    }
  });

  it('D: differentiation variable remains free', () => {
    // In D(x^2 + a, x), both x and a are free — x is still in the result
    const d = engine.expr(['D', ['Add', ['Power', 'x', 2], 'a'], 'x']);
    expect(d.unknowns).toContain('a');
    expect(d.unknowns).toContain('x');
  });

  it('ForAll: should exclude quantified variable', () => {
    // n is free, k is bound by the quantifier
    const forall = engine.expr([
      'ForAll',
      ['Element', 'k', ['Range', 1, 'n']],
      ['Greater', 'k', 0],
    ]);
    expect(forall.unknowns).toContain('n');
    expect(forall.unknowns).not.toContain('k');
  });
});

describe('FREE_VARIABLES (lambdas & integrals)', () => {
  it('lambda: excludes its parameter', () => {
    // (x) ↦ x^2 + b  — x is bound, b is free
    const lambda = engine.parse('f(x) := x^2 + b').op2;
    expect(lambda.freeVariables).toEqual(['b']);
  });

  it('lambda: excludes multiple parameters', () => {
    const lambda = engine.box(['Function', ['Add', 'x', 'y', 'k'], 'x', 'y']);
    expect(lambda.freeVariables).toEqual(['k']);
  });

  it('definition: parameter does not leak (regression)', () => {
    // f(x) := x^2 + b  references b; the parameter x must NOT be reported
    const def = engine.parse('f(x) := x^2 + b');
    expect(def.freeVariables).not.toContain('x');
    expect(def.freeVariables).toContain('b');
  });

  it('integral: excludes the integration variable', () => {
    expect(engine.parse('\\int_0^\\pi \\sin(x) \\, dx').freeVariables).toEqual(
      []
    );
  });

  it('integral: keeps a free coefficient (regression)', () => {
    // ∫ a·sin(x) dx depends on a, not x.
    const expr = engine.parse('\\int_0^\\pi a \\sin(x) \\, dx');
    expect(expr.freeVariables).toContain('a');
    expect(expr.freeVariables).not.toContain('x');
  });

  it('integral: integrand binds only the integration variable', () => {
    // The canonical integrand Function binds only x (not the free coefficient
    // a), so introspecting the integrand directly is correct — not just the
    // whole integral.
    const integrand = engine.parse('\\int_0^\\pi a \\sin(x) \\, dx').op1;
    expect(integrand.operator).toBe('Function');
    expect(integrand.unknowns).toEqual(['a']);
  });

  it('integral: keeps free bounds', () => {
    expect(engine.parse('\\int_a^b \\sin(x) \\, dx').freeVariables).toEqual([
      'a',
      'b',
    ]);
  });

  it('limit: excludes the limit variable', () => {
    const expr = engine.parse('\\lim_{t \\to 0} (t + z)');
    expect(expr.freeVariables).toContain('z');
    expect(expr.freeVariables).not.toContain('t');
  });

  it('symbols still includes bound variables', () => {
    // freeVariables excludes bound vars; symbols does not
    expect(engine.parse('\\sum_{i=1}^{n} i').symbols).toContain('i');
  });
});

describe('FREE_VARIABLES (structural tier)', () => {
  // The bound variables of a STRUCTURAL tree come from the operator
  // definition's binding sites, which know the raw parse spellings — so a
  // structural answer matches the canonical one. See
  // `docs/SCOPING-MODEL.md` A3.
  const body = ['Power', 'n', 2];

  it.each([
    ['Tuple', ['Tuple', 'n', 1, 10]],
    ['Limits', ['Limits', 'n', 1, 10]],
    ['Element', ['Element', 'n', ['Range', 1, 10]]],
    ['bare symbol', 'n'],
  ])('structural Sum: excludes the index (%s spelling)', (_name, limits) => {
    const sum = engine.box(['Sum', body, limits] as any, { structural: true });
    expect(sum.freeVariables).toEqual([]);
    expect(sum.unknowns).toEqual([]);
  });

  it('structural Product: excludes the index', () => {
    const p = engine.box(['Product', body, ['Tuple', 'n', 1, 10]], {
      structural: true,
    });
    expect(p.freeVariables).toEqual([]);
  });

  it('structural/canonical route parity', () => {
    const json = ['Sum', ['Multiply', 'a', body], ['Tuple', 'n', 1, 10]];
    const structural = engine.box(json as any, { structural: true });
    const canonical = engine.box(json as any);
    expect(structural.freeVariables).toEqual(['a']);
    expect(canonical.freeVariables).toEqual(structural.freeVariables);
    expect(structural.unknowns).toEqual(canonical.unknowns);
  });

  it('structural Function literal: still excludes its parameters', () => {
    const f = engine.box(['Function', ['Add', 'x', 'b'], 'x'], {
      structural: true,
    });
    expect(f.freeVariables).toEqual(['b']);
  });

  it('a node with no definition reads the sites of its operator name', () => {
    // `canonical: false` leaves the node unbound (no operator definition).
    // The binding sites of a raw `Sum` are read by the selector of the
    // definition that the name `Sum` has (`rawClauseOrdering()`), which
    // reads the `Tuple` spelling too: `n` is bound, as in the canonical form.
    const raw = engine.box(['Sum', body, ['Tuple', 'n', 1, 10]], {
      canonical: false,
    });
    expect(raw.operatorDefinition).toBeUndefined();
    expect(raw.freeVariables).toEqual([]);

    const rawLimits = engine.box(['Sum', body, ['Limits', 'n', 1, 10]], {
      canonical: false,
    });
    expect(rawLimits.freeVariables).toEqual([]);
  });
});

describe('DEFINES', () => {
  it('value assignment defines its target', () => {
    expect(engine.parse('a := 3').defines).toEqual(['a']);
  });

  it('function definition defines the function name', () => {
    expect(engine.parse('f(x) := x^2').defines).toEqual(['f']);
  });

  it('non-definitions define nothing', () => {
    expect(engine.parse('2 + 2').defines).toEqual([]);
    expect(engine.parse('f(1024)').defines).toEqual([]);
  });

  it('Block defines each assignment/declaration', () => {
    const block = engine.box([
      'Block',
      ['Declare', 'a', "'unknown'", 1],
      ['Declare', 'b', 'integer', 0],
      ['Add', 'a', 'b'],
    ]);
    expect(block.defines).toEqual(['a', 'b']);
  });

  it('destructuring assignment defines each name of its pattern', () => {
    // The `_` position binds nothing.
    const assign = engine.box(['Assign', ['Tuple', 'a', '_', 'b'], 'v']);
    expect(assign.defines).toEqual(['a', 'b']);
    expect(assign.references).toEqual(['v']);
    const block = engine.box([
      'Block',
      [
        'Declare',
        ['Tuple', 'a', ['Tuple', 'b', 'c']],
        "'unknown'",
        ['Tuple', 1, ['Tuple', 2, 3]],
      ],
      ['Add', 'a', 'b', 'c'],
    ]);
    expect(block.defines).toEqual(['a', 'b', 'c']);
    expect(block.references).toEqual([]);
  });

  it('references = freeVariables minus defines (notebook composition)', () => {
    const cell = engine.parse('f(x) := x^2 + b');
    const refs = cell.freeVariables.filter((s) => !cell.defines.includes(s));
    expect(cell.defines).toEqual(['f']);
    expect(refs).toEqual(['b']);
  });
});

// A `Program` writes its names in the caller scope. A name that a statement
// reads after an earlier statement writes it is not an input of the program.
describe('PROGRAM DEFINES / REFERENCES', () => {
  it('a recursive function that the program declares is an output, not an input', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(['Function', ['Add', 'm', 10], 'm']));
    const json = [
      'Program',
      [
        'Declare',
        'f',
        "'unknown'",
        [
          'Function',
          ['If', ['LessEqual', 'm', 0], 1, ['f', ['Add', 'm', -1]]],
          'm',
        ],
      ],
      ['f', 2],
    ];
    for (const program of [ce.box(json), ce.box(json, { form: 'raw' })]) {
      expect(program.references).toEqual([]);
      expect(program.defines).toEqual(['f']);
      expect(program.unknowns).toEqual([]);
    }
    expect(ce.box(json).evaluate().json).toEqual(1);
  });

  it('a name that the program assigns before it reads it is not an input', () => {
    // A canonical `Program` refuses an assignment to a name that no scope
    // declares.
    const ce = new ComputeEngine();
    ce.declare('a', 'real');
    const json = ['Program', ['Assign', 'a', 1], ['Add', 'a', 'b']];
    for (const program of [ce.box(json), ce.box(json, { form: 'raw' })]) {
      expect(program.references).toEqual(['b']);
      expect(program.defines).toEqual(['a']);
      expect(program.unknowns).toEqual(['b']);
    }
  });

  it('a name that the program reads before it writes it is an input', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 7);
    for (const json of [
      ['Program', ['Assign', 'a', ['Add', 'a', 1]], 'a'],
      ['Program', ['Add', 'a', 1], ['Assign', 'a', 2]],
    ]) {
      const program = ce.box(json);
      expect(program.references).toEqual(['a']);
      expect(program.defines).toEqual(['a']);
    }
    // A declaration whose initializer reads its own name reads the name of
    // the caller scope.
    const declaration = ce.box([
      'Program',
      ['Declare', 'y', "'real'", ['Add', 'y', 1]],
    ]);
    expect(declaration.references).toEqual(['y']);
  });

  it('a name that the program declares with no value is not an input', () => {
    const program = new ComputeEngine().box([
      'Program',
      ['Declare', 'y', "'real'"],
      ['Add', 'y', 1],
    ]);
    expect(program.references).toEqual([]);
    expect(program.defines).toEqual(['y']);
  });

  it('a function that the program defines is not an input, at any place', () => {
    // `canonicalProgram()` moves a `DefineFunction` before the other
    // statements.
    const ce = new ComputeEngine();
    const json = [
      'Program',
      ['h', 'c'],
      ['DefineFunction', 'h', ['Function', ['h', 'm'], 'm']],
    ];
    for (const program of [ce.box(json), ce.box(json, { form: 'raw' })]) {
      expect(program.references).toEqual(['c']);
      expect(program.defines).toEqual(['h']);
    }
  });
});

describe('REFERENCED_FUNCTIONS / REFERENCES', () => {
  // Fresh engine per test: `f`/`g`/`h` must be functions so calls parse as
  // applications rather than implicit multiplication.
  const fnEngine = () => {
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    ce.declare('g', 'function');
    ce.declare('h', 'function');
    return ce;
  };

  it('reports the applied function head (excluded from symbols/freeVariables)', () => {
    const expr = fnEngine().parse('f(1024)');
    expect(expr.symbols).toEqual([]);
    expect(expr.freeVariables).toEqual([]);
    expect(expr.referencedFunctions).toEqual(['f']);
    expect(expr.references).toEqual(['f']);
  });

  it('recovers the call edge a definition references', () => {
    const cell = fnEngine().parse('g(x) := f(x) + 1', { strict: false });
    expect(cell.defines).toEqual(['g']);
    expect(cell.referencedFunctions).toEqual(['f']);
    expect(cell.references).toEqual(['f']);
  });

  it('references unions value and function dependencies', () => {
    const cell = fnEngine().parse('g(x) := f(x) + a', { strict: false });
    expect(cell.references).toEqual(['a', 'f']);
  });

  it('excludes built-in operators', () => {
    const expr = fnEngine().parse('\\sin(x) + \\cos(x)');
    expect(expr.referencedFunctions).toEqual([]);
    expect(expr.references).toEqual(['x']);
  });

  it('reports nested call heads', () => {
    expect(fnEngine().parse('f(g(h(x)))').referencedFunctions).toEqual([
      'f',
      'g',
      'h',
    ]);
  });

  it('drops self-reference of a recursive definition', () => {
    const cell = fnEngine().parse('g(x) := g(x - 1)', { strict: false });
    expect(cell.defines).toEqual(['g']);
    expect(cell.referencedFunctions).toEqual(['g']);
    expect(cell.references).toEqual([]);
  });

  it('excludes a function-typed parameter bound by an enclosing scope', () => {
    // ["Function", ["p", "x"], "p"] — p is the bound parameter, not a free
    // function reference.
    const ce = new ComputeEngine();
    const lambda = ce.function(
      'Function',
      [
        ce.function('p', [ce.symbol('x')], { canonical: false }),
        ce.symbol('p'),
      ],
      { canonical: false }
    );
    expect(lambda.referencedFunctions).toEqual([]);
  });

  it('works on raw (non-canonical) cells', () => {
    const cell = fnEngine().parse('g(x) := f(x) + 1', {
      form: 'raw',
      strict: false,
    });
    expect(cell.referencedFunctions).toEqual(['f']);
    expect(cell.references).toEqual(['f']);
  });

  // A name is referenced whether or not it already has a value or a
  // definition: a notebook whose cells have been evaluated keeps its edges.
  // `freeVariables` still lists only the symbols with no value. (CE-499.)
  it.each([
    [
      'defined with :=',
      (ce: ComputeEngine) => ce.parse('f(x):=x^2').evaluate(),
    ],
    [
      'assigned a function',
      (ce: ComputeEngine) => ce.assign('f', ce.parse('x \\mapsto x^2')),
    ],
    [
      'declared with a signature',
      (ce: ComputeEngine) =>
        ce.declare('f', { signature: '(number) -> number' }),
    ],
  ])('references a function %s', (_label, setup) => {
    const ce = new ComputeEngine();
    setup(ce);
    const cell = ce.parse('g(x) := f(x) + a', { form: 'raw', strict: false });
    expect(cell.referencedFunctions).toEqual(['f']);
    expect(cell.references).toEqual(['a', 'f']);
  });

  it('references a symbol that has a value', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 5);
    const cell = ce.parse('g(x) := x + a', { form: 'raw', strict: false });
    expect(cell.references).toEqual(['a']);
    expect(ce.parse('a + y').freeVariables).toEqual(['y']);
  });

  it('does not reference a user constant, bound or not', () => {
    const ce = new ComputeEngine();
    ce.declare('c', { value: 5, isConstant: true });
    expect(ce.box(['Add', 'c', 'x'], { form: 'raw' }).references).toEqual([
      'x',
    ]);
    expect(ce.box(['Add', 'c', 'x']).references).toEqual(['x']);
  });

  it('classifies a call by the definition it calls', () => {
    // The number `N` is not callable: `N(x)` calls the library `N`.
    const ce = new ComputeEngine();
    ce.assign('N', 85);
    const call = ce.box(['N', 'x'], { form: 'structural' });
    expect(call.referencedFunctions).toEqual([]);
    expect(call.references).toEqual(['x']);
  });

  it('does not reference an operator of a loaded or extended library', () => {
    const ce = new ComputeEngine();
    ce.loadLibrary({
      name: 'ticks',
      definitions: {
        Tick: { signature: '(number) -> number', evaluate: ([x]) => x },
      },
    });
    expect(ce.box(['Add', ['Tick', 'x'], 'a']).references).toEqual(['a', 'x']);
    ce.declare('Sin', { description: 'patched' }, { extend: true });
    expect(ce.parse('\\sin(x)').references).toEqual(['x']);
  });

  it('references a user function passed as an operand, not a library one', () => {
    const ce = new ComputeEngine();
    ce.parse('f(x):=x^2').evaluate();
    expect(ce.box(['Map', 'L', 'f']).references).toEqual(['L', 'f']);
    expect(ce.box(['Reduce', 'L', 'Add']).references).toEqual(['L']);
  });
});

describe('APPLIED_NON_FUNCTIONS', () => {
  it('reports an undefined function application, not a declared one', () => {
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    expect(ce.appliedNonFunctions('f(x) + g(x)')).toEqual(['g']);
  });

  it('reports nested undefined applications', () => {
    const ce = new ComputeEngine();
    expect(ce.appliedNonFunctions('g(h(x))')).toEqual(['g', 'h']);
  });

  it('does not report numeric-coefficient multiplication', () => {
    const ce = new ComputeEngine();
    expect(ce.appliedNonFunctions('2(x+1)')).toEqual([]);
  });

  it('does not report a known builtin function', () => {
    const ce = new ComputeEngine();
    expect(ce.appliedNonFunctions('\\sin(x)')).toEqual([]);
  });

  it('is scope-aware: declaring as a function suppresses the report', () => {
    const ce = new ComputeEngine();
    expect(ce.appliedNonFunctions('g(x)')).toEqual(['g']);
    ce.declare('g', 'function');
    expect(ce.appliedNonFunctions('g(x)')).toEqual([]);
  });

  it('has no side effects (does not declare symbols)', () => {
    const ce = new ComputeEngine();
    ce.appliedNonFunctions('g(x)');
    expect(ce.lookupDefinition('g')).toBeUndefined();
  });

  it.each(['i', 'j'])(
    'reports the letter %s of the imaginary unit by its name',
    (letter) => {
      const ce = new ComputeEngine({
        latexOptions: { imaginaryUnit: letter },
      });
      expect(ce.appliedNonFunctions(`${letter}(x) + g(x)`)).toEqual([
        'g',
        letter,
      ]);
      ce.declare(letter, 'function');
      expect(ce.appliedNonFunctions(`${letter}(x)`)).toEqual([]);
    }
  );

  it('still reports a head whose function-ness was only inferred from an application', () => {
    // Parsing `g(x)` declares `g` an inferred function with no body; that is
    // the engine's guess, not a definition by the host.
    const ce = new ComputeEngine();
    ce.parse('g(x)');
    expect(ce.parse('\\mathrm{myfn}(2)').evaluate().toString()).toBe('myfn(2)');
    expect(ce.appliedNonFunctions('g(x)')).toEqual(['g']);
    expect(ce.appliedNonFunctions('\\mathrm{myfn}(2)')).toEqual(['myfn']);
    ce.declare('f', 'function');
    expect(ce.appliedNonFunctions('f(x) + g(x)')).toEqual(['g']);
    ce.assign('g', ce.parse('x \\mapsto 2x'));
    expect(ce.appliedNonFunctions('g(x)')).toEqual([]);
  });
});
