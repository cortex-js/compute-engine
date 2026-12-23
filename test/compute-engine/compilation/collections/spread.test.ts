import { ComputeEngine } from '../../../../src/compute-engine';

//
// `Spread` — the engine marker behind the Epsil spread syntax `f(...t)`.
//
// A `Spread` operand whose argument is a literal `Tuple` or `List` splices
// before the operands of the call are canonicalized; a symbolic argument defers — argument
// validation and the operator's canonical handler are both skipped — until
// the enclosing call's evaluation (step 0 of `_computeValue`) resolves the
// tuple, splices its elements, and rebuilds the call through `ce.function`,
// which re-runs canonicalization and validation on the real arguments.
//
// A tuple or a finite `List` spreads (decision D10 of
// `docs/plans/2026-11-29-tuple-as-value.md`): another definite value (a
// number, a string) is an `incompatible-type` error; an unresolved argument
// leaves the call symbolic (a `Spread` operand must never bind positionally
// to a parameter).
//

describe('Spread: canonicalization', () => {
  test('a literal tuple splices at canonicalization', () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.parse('(x, y) \\mapsto x + 2 y'));
    const e = ce.box(['a', ['Spread', ['Tuple', 3, 4]]]);
    expect(e.toString()).toBe('a(3, 4)');
    expect(e.evaluate().isSame(11)).toBe(true);
  });

  test('a symbolic spread stays a Spread operand, deferring validation', () => {
    const ce = new ComputeEngine();
    // Strict mode, explicit arity-2 signature: without deferral this would
    // canonicalize to a missing-argument error.
    ce.declare('h', '(number, number) -> number');
    const e = ce.box(['h', ['Spread', 'p']]);
    expect(e.isValid).toBe(true);
    expect(e.ops?.[0].operator).toBe('Spread');
  });

  test('a numeric head with a spread skips the numeric fast path', () => {
    const ce = new ComputeEngine();
    // Without the fast-path deferral, single-operand `Add` unwraps to its
    // argument and the spread is lost.
    const e = ce.box(['Add', ['Spread', 't']]);
    expect(e.operator).toBe('Add');
    expect(e.ops?.[0].operator).toBe('Spread');
  });
});

describe('Spread: evaluation splices a tuple value', () => {
  test('user function, box route and function route agree', () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.parse('(x, y) \\mapsto x + 2 y'));
    ce.assign('p', ce.box(['Tuple', 3, 4]));
    expect(
      ce
        .box(['a', ['Spread', 'p']])
        .evaluate()
        .isSame(11)
    ).toBe(true);
    expect(
      ce
        .function('a', [ce.box(['Spread', 'p'])])
        .evaluate()
        .isSame(11)
    ).toBe(true);
  });

  test('numeric heads re-canonicalize after the splice', () => {
    const ce = new ComputeEngine();
    ce.assign('t', ce.box(['Tuple', 1, 2, 3]));
    ce.assign('u', ce.box(['Tuple', 8, 2]));
    expect(
      ce
        .box(['Add', ['Spread', 't']])
        .evaluate()
        .isSame(6)
    ).toBe(true);
    expect(
      ce
        .box(['Add', 10, ['Spread', 't']])
        .evaluate()
        .isSame(16)
    ).toBe(true);
    expect(
      ce
        .box(['Multiply', ['Spread', 't']])
        .evaluate()
        .isSame(6)
    ).toBe(true);
    expect(
      ce
        .box(['Divide', ['Spread', 'u']])
        .evaluate()
        .isSame(4)
    ).toBe(true);
    expect(
      ce
        .box(['Power', ['Spread', 'u']])
        .evaluate()
        .isSame(64)
    ).toBe(true);
  });

  test('variadic built-ins accept a spread', () => {
    const ce = new ComputeEngine();
    ce.assign('t', ce.box(['Tuple', 3, 41, 7]));
    expect(
      ce
        .box(['Max', ['Spread', 't']])
        .evaluate()
        .isSame(41)
    ).toBe(true);
    expect(
      ce
        .box(['GCD', ['Spread', ['Tuple', 48, 36]]])
        .evaluate()
        .isSame(12)
    ).toBe(true);
  });

  test('numericApproximation applies to the rebuilt call', () => {
    const ce = new ComputeEngine();
    const v = ce.box(['Divide', ['Spread', ['Tuple', 1, 3]]]).N();
    expect(v.re).toBeCloseTo(1 / 3, 10);
  });

  test('async evaluation splices too', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.parse('(x, y) \\mapsto x + 2 y'));
    ce.assign('p', ce.box(['Tuple', 3, 4]));
    const v = await ce.box(['a', ['Spread', 'p']]).evaluateAsync();
    expect(v.isSame(11)).toBe(true);
  });
});

describe('Spread: non-tuple arguments', () => {
  test('an unresolved symbol leaves the call symbolic', () => {
    const ce = new ComputeEngine();
    const v = ce.box(['g', ['Spread', 'w']]).evaluate();
    expect(v.operator).toBe('g');
    expect(v.ops?.[0].operator).toBe('Spread');
  });

  test('a definite non-tuple value is an incompatible-type error', () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.parse('(x, y) \\mapsto x + 2 y'));
    ce.assign('n', 5);
    const v = ce.box(['a', ['Spread', 'n']]).evaluate();
    expect(v.isValid).toBe(false);
    expect(v.toString()).toContain('incompatible-type');
  });

  test('a finite List spreads', () => {
    // Decision D10 of `docs/plans/2026-11-29-tuple-as-value.md`.
    const ce = new ComputeEngine();
    ce.assign('a', ce.parse('(x, y) \\mapsto x + 2 y'));
    ce.assign('l', ce.box(['List', 3, 4]));
    const v = ce.box(['a', ['Spread', 'l']]).evaluate();
    expect(v.toString()).toBe('11');
  });

  test('a bare Spread of a finite List is a Sequence', () => {
    const ce = new ComputeEngine();
    ce.assign('l', ce.box(['List', 3, 4]));
    expect(ce.box(['Spread', 'l']).evaluate().json).toEqual(['Sequence', 3, 4]);
  });

  test('the error of a spread number names a tuple or a list', () => {
    const ce = new ComputeEngine();
    ce.assign('n', 5);
    expect(ce.box(['Max', ['Spread', 'n'], 1]).evaluate().json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'list | tuple'", "'5'"],
      'n',
    ]);
  });
});

//
// Compilation: a Spread operand is spliced STATICALLY — a literal tuple
// directly, a tuple-typed argument via positional `At` accesses. Unknown
// arity fails closed: a dynamic JS/Python spread would silently
// mis-bind on an arity mismatch instead of erroring like the interpreter.
//
describe('Spread: compilation', () => {
  const {
    compile,
  } = require('../../../../src/compute-engine/compilation/compile-expression');

  test('a literal tuple spread compiles (spliced at canonicalization)', () => {
    const ce = new ComputeEngine();
    const r = compile(ce.box(['Add', ['Spread', ['Tuple', 1, 2, 3]], 10]));
    expect(r?.success).toBe(true);
    expect(r!.run!()).toBe(16);
  });

  test('unknown arity fails closed', () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.parse('(x, y) \\mapsto x + 2 y'));
    const r = compile(ce.box(['a', ['Spread', 'w']]));
    expect(r?.success).toBe(false);
  });

  test('a NOMINAL type over a tuple declines', () => {
    // A nominal type is not a subtype of the tuple it names, so `At` rejects
    // an operand carrying the tag and the interpreter leaves such a spread
    // symbolic. Reading the arity through the tag spliced anyway and reported
    // the resulting `incompatible-type` error node instead of this decline.
    const ce = new ComputeEngine();
    ce.declareType('Pt', 'tuple<number, number>');
    ce.declare('p', 'Pt');
    ce.assign('a', ce.parse('(x, y) \\mapsto x + 2 y'));
    expect(ce.box(['a', ['Spread', 'p']]).evaluate().operator).toBe('a');
    const r = compile(ce.box(['a', ['Spread', 'p']]));
    expect(r?.success).toBe(false);
    expect(r?.error).not.toContain('incompatible-type');
  });

  test.each([
    ['a bare tuple type (arity unknown)', 'tuple'],
    ['a list', 'list<number>'],
    ['a fixed-shape vector', 'vector<number^3>'],
  ] as const)('%s does not spread-compile', (_label, type) => {
    const ce = new ComputeEngine();
    ce.declare('p', type);
    ce.assign('a', ce.parse('(x, y) \\mapsto x + 2 y'));
    const r = compile(ce.box(['a', ['Spread', 'p']]));
    expect(r?.success).toBe(false);
  });
});

// The elements of a literal tuple or list are the operands of the call, also
// for an operator that holds or binds an operand (CE-4094).
describe('Spread of a literal: the call has the elements as operands', () => {
  test.each(['Tuple', 'List'])('a %s, before evaluation', (literal) => {
    const ce = new ComputeEngine();
    const spread = ['Spread', [literal, 'x', 'y']];
    expect(ce.box(['f', spread]).json).toEqual(['f', 'x', 'y']);
    expect(ce.box(['Multiply', spread]).json).toEqual(['Multiply', 'x', 'y']);
    expect(ce.function('f', [ce.box(spread, { form: 'raw' })]).json).toEqual([
      'f',
      'x',
      'y',
    ]);
  });

  test.each(['Tuple', 'List'])('a %s in a lazy operator', (literal) => {
    const spread = (...xs: unknown[]) => ['Spread', [literal, ...xs]];
    const value = (json: unknown) =>
      new ComputeEngine()
        .box(json as never)
        .evaluate()
        .toString();
    expect(value(['If', spread('True', 1, 2)])).toBe('1');
    expect(value(['D', spread(['Power', 'x', 2], 'x')])).toBe('2x');
    expect(value(['Integrate', ['Power', 'x', 2], spread('x')])).toBe(
      '1/3 * x^3'
    );
    expect(value(['Limit', ['Power', 'x', 2], spread('x', 3)])).toBe('9');
    expect(
      value([
        'Apply',
        ['Function', ['Subtract', 'a', 'b'], 'a', 'b'],
        spread(5, 3),
      ])
    ).toBe('2');
  });

  test('the number of arguments is checked when the call is boxed', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Sin', ['Spread', ['List', 1, 2]]]).isValid).toBe(false);
  });

  test('a tuple does not splice into a list or a set literal', () => {
    const ce = new ComputeEngine();
    for (const head of ['List', 'Set'])
      expect(ce.box([head, ['Spread', ['Tuple', 1, 2]]]).isValid).toBe(false);
  });
});

describe('Spread of a literal in a number constructor (CE-4094)', () => {
  test.each(['Tuple', 'List'])('Complex of a %s', (literal) => {
    const ce = new ComputeEngine();
    const spread = ['Spread', [literal, 3, 4]];
    expect(ce.box(['Complex', spread]).evaluate().toString()).toBe('(3 + 4i)');
    expect(ce.box(['Rational', spread]).evaluate().toString()).toBe('3/4');
  });
});
