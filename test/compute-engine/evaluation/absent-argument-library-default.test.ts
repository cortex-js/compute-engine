import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// One default for an absent argument at a library parameter that excludes
// absence (rule R3, user decision P2 of
// `docs/plans/2026-10-21-presence-contracts-and-assertion.md`, 2026-10-21):
// an `incompatible-type` error naming the parameter, as a user function
// answers for the same argument. The exceptions stay explicit: a declared
// `handle`, a resolved `propagate` (numeric and collection operators answer
// the marker of their result), an operator that holds its operands, and a
// parameter read as a form (`expression`, `symbol`) or admitting anything
// (`any`, `unknown`). An expression transformer holds its operand but refuses
// it when the operand it reduced is absent (CE-70), and so does a polynomial
// operator (CE-2648).
//
// The Epsil static check does not report a possibly absent argument at such
// a parameter: `Missing` is a result only (user decision of 2026-11-02), and
// the result type of an accessor leaves the marker implicit. The discharges
// `?!`, `??` and a guard are accepted.
//

let ce: ComputeEngine;
beforeEach(() => {
  // A declared type cannot name `missing`, but a store into a declared name
  // accepts `Missing`.
  ce = new ComputeEngine();
  ce.declare('om', 'string');
  ce.assign('om', ce.Missing);
  ce.declare('ob', 'boolean');
  ce.assign('ob', ce.Missing);
});

function run(source: string): { value: string; diagnostics: string[] } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.toString(),
    diagnostics: r.diagnostics.map((d) =>
      Array.isArray(d.message) ? d.message.join(' ') : String(d.message)
    ),
  };
}

describe('the evaluation default', () => {
  test.each([
    ['ToUpperCase', 'om', 'character | string'],
    ['Trim', 'om', 'broadcastable<character | string>'],
    ['Parse', 'om', 'string'],
    ['Boole', 'ob', 'boolean'],
    ['IsSatisfiable', 'ob', 'boolean'],
  ])(
    '%s refuses an absent argument, naming the parameter',
    (op, arg, param) => {
      const v = ce.box([op, arg]).evaluate();
      expect(v.operator).toBe('Error');
      expect(v.toString()).toBe(
        `Error(ErrorCode("incompatible-type", "${param}", "missing"), "Missing")`
      );
    }
  );

  test('the resolved rule reads the definition', () => {
    const def = (name: string) => ce.lookupDefinition(name)!.operator!;
    expect(def('ToUpperCase').refusesAbsentOperandAt(0)).toBe(true);
    expect(def('Boole').refusesAbsentOperandAt(0)).toBe(true);
    // `any`: the operand may be meant as data, absent or not.
    expect(def('KeyValuePair').refusesAbsentOperandAt(1)).toBe(false);
    // A form: an absent symbol is a form too.
    expect(def('Condition').refusesAbsentOperandAt(0)).toBe(false);
    // A declared behavior wins.
    expect(def('Coalesce').refusesAbsentOperandAt(0)).toBe(false);
    expect(def('Length').refusesAbsentOperandAt(0)).toBe(false);
    // Numbers and collections propagate.
    expect(def('Sin').refusesAbsentOperandAt(0)).toBe(false);
    expect(def('Reverse').refusesAbsentOperandAt(0)).toBe(false);
  });

  test('a parameter admitting anything still takes the absent value', () => {
    expect(ce.box(['KeyValuePair', "'a'", 'om']).evaluate().toString()).toBe(
      '("a", "Missing")'
    );
  });

  test('the declared behaviors are unchanged', () => {
    expect(ce.box(['Length', 'om']).evaluate().toString()).toBe('"Missing"');
    // A comparison with an absent operand is `False` (user decision of
    // 2026-11-02, two-valued comparisons).
    expect(ce.box(['Equal', 'om', "'a'"]).evaluate().symbol).toBe('False');
    expect(ce.box(['Sin', 'Missing']).evaluate().toString()).toBe('"Missing"');
    expect(ce.box(['Coalesce', 'om', "'d'"]).evaluate().string).toBe('d');
  });

  test('an absent condition is False', () => {
    // User decision of 2026-11-02, two-valued comparisons. Before, it had
    // its own error message.
    expect(ce.box(['If', 'ob', 1, 2]).evaluate().toString()).toBe('2');
  });

  test('the refusal is at evaluation, not at boxing', () => {
    // A canonical form must not depend on the value assigned to a symbol:
    // the call boxes without an error while `w` holds the absent value, the
    // evaluation refuses it, and the same boxed expression evaluates to the
    // string once `w` holds one. The symbol is declared: an undeclared
    // symbol assigned `Missing` is inferred `missing`, a type that no
    // admission matches to `character | string` (as `n := 5; ToUpperCase(n)`
    // is refused), so that form is a type error at boxing on every route.
    ce.declare('w', 'string');
    ce.assign('w', ce.Missing);
    const expr = ce.box(['ToUpperCase', 'w']);
    expect(expr.isValid).toBe(true);
    expect(expr.evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "character | string", "missing"), "Missing")'
    );
    ce.assign('w', ce.string('abc'));
    expect(expr.evaluate().toString()).toBe('"ABC"');
  });

  test('the asynchronous route answers the same', async () => {
    const v = await ce.box(['ToUpperCase', 'om']).evaluateAsync();
    expect(v.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "character | string", "missing"), "Missing")'
    );
  });
});

describe('an expression transformer (CE-70)', () => {
  // The transformers hold their operand, so the evaluation driver does not
  // see its value. Each refuses the operand it reduced when its static type
  // is `missing`, with the error the driver gives at a `value` parameter.
  const OUT_OF_RANGE = ['At', ['List', "'a'", "'b'"], 5];

  test.each([
    ['Expand'],
    ['ExpandAll'],
    ['PiecewiseExpand'],
    ['Factor'],
    ['Together'],
    ['Distribute'],
    ['Cancel'],
    ['PartialFraction'],
    ['Apart'],
    ['TrigExpand'],
    ['TrigToExp'],
    ['TrigReduce'],
  ])('%s refuses an accessor out of range', (op) => {
    const v = ce.box([op, OUT_OF_RANGE] as any).evaluate();
    expect(v.operator).toBe('Error');
    expect(v.json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'value'", "'missing'"],
      expect.anything(),
      ['ErrorTrace', ['ErrorFrame', `'${op}'`, 1]],
    ]);
  });

  test('a symbol that holds the absent value is refused', () => {
    expect(ce.box(['Expand', 'om']).evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "value", "missing"), "Missing")'
    );
  });

  test('an index read from a symbol is resolved first', () => {
    ce.assign('k', 5);
    ce.assign('S', ce.expr(['List', "'a'", "'b'"]));
    const v = ce.box(['Factor', ['At', 'S', 'k']]).evaluate();
    expect(v.json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'value'", "'missing'"],
      ['At', ['List', "'a'", "'b'"], 5],
      ['ErrorTrace', ['ErrorFrame', "'Factor'", 1]],
    ]);
  });

  test('each operand of Factor and each route of a variable', () => {
    const at = (json: unknown) =>
      (ce.box(json as any).evaluate().json as any[])[3];
    expect(at(['Factor', OUT_OF_RANGE, 'x'])).toEqual([
      'ErrorTrace',
      ['ErrorFrame', "'Factor'", 1],
    ]);
    expect(at(['Factor', OUT_OF_RANGE, 'x', ['Sqrt', 2]])).toEqual([
      'ErrorTrace',
      ['ErrorFrame', "'Factor'", 1],
    ]);
    expect(
      at(['Factor', ['Subtract', ['Power', 'x', 2], 2], 'x', OUT_OF_RANGE])
    ).toEqual(['ErrorTrace', ['ErrorFrame', "'Factor'", 3]]);
    expect(at(['Cancel', OUT_OF_RANGE, 'x'])).toEqual([
      'ErrorTrace',
      ['ErrorFrame', "'Cancel'", 1],
    ]);
    expect(at(['Apart', OUT_OF_RANGE, 'x'])).toEqual([
      'ErrorTrace',
      ['ErrorFrame', "'Apart'", 1],
    ]);
  });

  test('the asynchronous route answers the same', async () => {
    const v = await ce.box(['Expand', OUT_OF_RANGE] as any).evaluateAsync();
    expect(v.operator).toBe('Error');
  });

  test('a present operand is transformed as before', () => {
    const value = (json: unknown) =>
      ce
        .box(json as any)
        .evaluate()
        .toString();
    expect(value(['Expand', ['Power', ['Add', 'x', 1], 2]])).toBe(
      'x^2 + 2x + 1'
    );
    expect(value(['Factor', ['Subtract', ['Power', 'x', 2], 1]])).toBe(
      '(x - 1) * (x + 1)'
    );
  });

  test('NaN, the absent value of a number, is data', () => {
    // An element out of range of a list of numbers is `NaN`, which a `value`
    // parameter reads as data: it is not refused, the transformer gives the
    // operand back, and its value is `NaN`.
    const v = ce.box(['Expand', ['At', ['List', 1, 2], 5]]).evaluate();
    expect(v.toString()).toBe('At([1,2], 5)');
    expect(v.evaluate().isNaN).toBe(true);
  });

  test('an index that the reduction folds is read', () => {
    ce.assign('n', 4);
    const v = ce
      .box(['Expand', ['At', ['List', "'a'", "'b'"], ['Add', 'n', 1]]])
      .evaluate();
    expect(v.operator).toBe('Error');
    // The reduction reads the length of a list too (CE-3505): the index is 5.
    const L = ['List', "'a'", "'b'"];
    const w = ce
      .box(['Expand', ['At', L, ['Add', ['Length', L], 3]]])
      .evaluate();
    expect(w.operator).toBe('Error');
  });

  test('an operand absent only by its value is not refused', () => {
    // The operand is not evaluated, and its static type does not show the
    // absence: the transformer gives it back. The reduction does not fold
    // the index `Floor(Sqrt(30))`, which is 5.
    const L = ['List', "'a'", "'b'"];
    const v = ce.box(['Expand', ['At', L, ['Floor', ['Sqrt', 30]]]]).evaluate();
    expect(v.operator).toBe('At');
  });
});

describe('a polynomial operator (CE-2648)', () => {
  // The polynomial operators hold their operands, as the transformers do,
  // and refuse each reduced operand whose static type is `missing`. They
  // read an absent operand as a constant polynomial before: the degree of
  // `At(["a", "b"], 5)` was `0`.
  const OUT_OF_RANGE = ['At', ['List', "'a'", "'b'"], 5];
  const refusal = (op: string, index: number) => [
    'Error',
    ['ErrorCode', "'incompatible-type'", "'value'", "'missing'"],
    OUT_OF_RANGE,
    ['ErrorTrace', ['ErrorFrame', `'${op}'`, index]],
  ];

  test.each([
    ['PolynomialDegree', [OUT_OF_RANGE, 'x']],
    ['CoefficientList', [OUT_OF_RANGE, 'x']],
    ['PolynomialRoots', [OUT_OF_RANGE, 'x']],
    ['Discriminant', [OUT_OF_RANGE, 'x']],
    ['PolynomialQuotient', [OUT_OF_RANGE, ['Add', 'x', 1], 'x']],
    ['PolynomialRemainder', [OUT_OF_RANGE, ['Add', 'x', 1], 'x']],
    ['PolynomialGCD', [OUT_OF_RANGE, 'x', 'x']],
    ['Resultant', [OUT_OF_RANGE, 'x', 'x']],
    ['GroebnerBasis', [OUT_OF_RANGE, ['List', 'x']]],
  ])('%s refuses an accessor out of range', (op, args) => {
    const v = ce.box([op, ...(args as unknown[])] as any).evaluate();
    expect(v.json).toEqual(refusal(op, 1));
  });

  test('the error names the position of the absent operand', () => {
    const v = ce
      .box(['PolynomialQuotient', ['Add', 'x', 1], OUT_OF_RANGE, 'x'] as any)
      .evaluate();
    expect(v.json).toEqual(refusal('PolynomialQuotient', 2));
  });

  test('without a variable, an absent operand is refused', () => {
    const v = ce.box(['PolynomialDegree', OUT_OF_RANGE] as any).evaluate();
    expect(v.json).toEqual(refusal('PolynomialDegree', 1));
  });

  test('a symbol that holds the absent value is refused', () => {
    const v = ce.box(['PolynomialDegree', 'om', 'x']).evaluate();
    expect(v.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "value", "missing"), "Missing")'
    );
    expect(v.json).toContainEqual([
      'ErrorTrace',
      ['ErrorFrame', "'PolynomialDegree'", 1],
    ]);
  });

  test('an operand that holds a variable whose value is absent stays unevaluated', () => {
    // The static type of `x` stays `missing`, and so does the type of each
    // operand that holds it: the type cannot show an absent coefficient, so
    // the call is neither refused nor evaluated.
    ce.assign('x', ce.Missing);
    const degree = (json: unknown) =>
      ce.box(['PolynomialDegree', json, 'x'] as any).evaluate().operator;
    expect(degree(['Add', 'x', 1])).toBe('PolynomialDegree');
    expect(degree(['Add', 'x', ['At', ['List', "'a'"], 5]])).toBe(
      'PolynomialDegree'
    );
    // An operand that does not hold the variable is still refused.
    expect(
      ce.box(['PolynomialDegree', OUT_OF_RANGE, 'x'] as any).evaluate().json
    ).toEqual(refusal('PolynomialDegree', 1));
  });

  test('GroebnerBasis refuses an absent list before it reads the variables', () => {
    const v = ce
      .box(['GroebnerBasis', OUT_OF_RANGE, ['List', 'x', 2]] as any)
      .evaluate();
    expect(v.json).toEqual(refusal('GroebnerBasis', 1));
    const w = ce
      .box([
        'GroebnerBasis',
        OUT_OF_RANGE,
        ['List', 'x'],
        ['Dictionary', ['Tuple', "'order'", "'bad'"]],
      ] as any)
      .evaluate();
    expect(w.json).toEqual(refusal('GroebnerBasis', 1));
  });

  test('an Epsil call refuses an element out of range', () => {
    const r = run(
      'let xs: list<string> = ["a"]\nlet i: integer = 3\npolynomialDegree(xs[i], x)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value).toBe(
      'Error(ErrorCode("incompatible-type", "value", "missing"), At(["a"], 3))'
    );
  });

  test('an absent element of a list of polynomials is not refused', () => {
    // The list is present; its element is not a polynomial, so the call
    // stays unevaluated.
    const v = ce
      .box(['GroebnerBasis', ['List', OUT_OF_RANGE, 'x'], ['List', 'x']] as any)
      .evaluate();
    expect(v.operator).toBe('GroebnerBasis');
  });

  test('a present operand gives its value as before', () => {
    const value = (json: unknown) =>
      ce
        .box(json as any)
        .evaluate()
        .toString();
    expect(
      value(['PolynomialDegree', ['Add', ['Power', 'x', 2], 1], 'x'])
    ).toBe('2');
    expect(
      value([
        'PolynomialQuotient',
        ['Subtract', ['Power', 'x', 3], 1],
        ['Subtract', 'x', 1],
        'x',
      ])
    ).toBe('x^2 + x + 1');
  });
});

describe('the Epsil static check at a library parameter', () => {
  const XS = 'let xs: list<string> = ["a"]\nlet i: integer = 1\n';

  test('a possibly absent argument is not reported', () => {
    // `xs[i]` is typed `string`: the marker of an accessor is implicit.
    const r = run(`${XS}trim(xs[i])`);
    expect(r.diagnostics).toEqual([]);
    expect(r.value).toBe('"a"');
  });

  test('the three discharges are accepted', () => {
    expect(run(`${XS}trim(xs[i]?!)`).diagnostics).toEqual([]);
    expect(run(`${XS}trim(xs[i] ?? "z")`).diagnostics).toEqual([]);
    expect(
      run(`${XS}let v = xs[i]\nif isMissing(v) { "" } else { trim(v) }`)
        .diagnostics
    ).toEqual([]);
  });

  test('a numeric or collection parameter is not reported', () => {
    expect(
      run('let zs: list<number> = [4]\nlet i: integer = 3\nzs[i] + 1')
    ).toEqual({ value: 'NaN', diagnostics: [] });
    expect(run(`${XS}length(xs[i])`).diagnostics).toEqual([]);
  });

  test('the absent case fails at run time with the parameter named', () => {
    const r = run(`${XS.replace('= 1', '= 3')}trim(xs[i]?!)`);
    expect(r.diagnostics).toEqual([]);
    expect(r.value).toContain('expected-present');
    const u = run(
      'let xs: list<string> = ["a"]\nlet i: integer = 3\ntrim(xs[i])'
    );
    expect(u.value).toContain('incompatible-type');
  });
});
