import { ComputeEngine } from '../../../src/compute-engine';
import {
  implicitVariableCandidates,
  implicitVariableCandidatesAsWritten,
} from '../../../src/compute-engine/boxed-expression/implicit-variable-rule';
import { binderSitesOf, parseEpsil } from '../../../src/epsil';
import { documentBindings } from '../../../src/epsil/occurrences';
import { operand } from '../../../src/math-json/utils';

// Symbolic formulas choose from written names. Numerical callbacks may
// read a stored formula: with G := sin(x), the variable of 2G is G in
// Integrate and x in NIntegrate.

const ONE_MINUS_COS_1 = 1 - Math.cos(1);

function engineWithG(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('G', ce.parse('\\sin(x)'));
  return ce;
}

describe('A formula that reads a symbol that holds a formula', () => {
  test('ND, NLimit and NIntegrate with no variable written', () => {
    const ce = engineWithG();
    expect(ce.expr(['ND', ['Multiply', 2, 'G'], 1]).evaluate().re).toBeCloseTo(
      2 * Math.cos(1),
      8
    );
    expect(ce.expr(['NLimit', ['Add', 'G', 1], 0]).evaluate().re).toBeCloseTo(
      1,
      10
    );
    expect(
      ce.expr(['NIntegrate', ['Multiply', 2, 'G'], 0, 1]).evaluate().re
    ).toBeCloseTo(2 * ONE_MINUS_COS_1, 10);
  });

  test('Limit with no variable written', () => {
    const ce = engineWithG();
    // The written G comes before x. Reading G explicitly gives sin(x)/x.
    const limit = ce.expr(['Limit', ['Divide', 'G', 'x'], 0]);
    expect(limit.json).toEqual([
      'Limit',
      ['Function', ['Block', ['Divide', 'G', 'x']], 'G'],
      0,
    ]);
    expect(limit.evaluate().re).toBe(0);
    expect(ce.expr(['Limit', ['Divide', ['Evaluate', 'G'], 'x'], 0]).evaluate().re).toBe(1);
  });

  test('definite integral with no variable written', () => {
    const ce = engineWithG();
    const integral = ce.parse('\\int_0^1 G + x');
    expect(integral.json).toEqual([
      'Integrate',
      ['Function', ['Block', ['Add', 'G', 'x']], 'G'],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(integral.evaluate().toString()).toBe('x + 1/2');
    const supplied = ce.parse('\\int_0^1 \\operatorname{Evaluate}(G) + x');
    expect(supplied.evaluate().toString()).toBe('3/2 - cos(1)');
    expect(supplied.N().re).toBeCloseTo(1.5 - Math.cos(1), 12);
  });

  test('indefinite integral with no variable written', () => {
    const ce = engineWithG();
    expect(ce.parse('\\int G + x').evaluate().toString()).toBe(
      '1/2 * G^2 + G * x'
    );
    expect(ce.parse('\\int \\operatorname{Evaluate}(G) + x').evaluate().toString()).toBe(
      '1/2 * x^2 - cos(x)'
    );
  });

  test('D and Series with no variable written', () => {
    const ce = engineWithG();
    expect(
      ce
        .expr(['D', ['Power', 'G', 2]])
        .evaluate()
        .toString()
    ).toBe('2G');
    expect(ce.expr(['D', ['Power', ['Evaluate', 'G'], 2]]).evaluate().toString())
      .toBe('2sin(x) * cos(x)');
    expect(ce.expr(['Series', ['Power', 'G', 2]]).json).toEqual([
      'Series',
      ['Power', 'G', 2],
      'G',
      0,
      5,
    ]);
  });

  test('a lone symbol whose formula reads a symbol that holds a formula', () => {
    const ce = engineWithG();
    ce.assign('H', ce.parse('G + x'));
    expect(ce.parse('\\int_0^1 H').evaluate().toString()).toBe('1/2');
    expect(ce.parse('\\int_0^1 \\operatorname{Evaluate}(H)').evaluate().toString()).toBe('3/2 - cos(1)');
    expect(ce.parse('\\int_0^1 2\\operatorname{Evaluate}(H)').N().re).toBeCloseTo(
      3 - 2 * Math.cos(1),
      12
    );
  });

  test('a literal with a written parameter and a limit that names none', () => {
    // Supply the formula of `G` explicitly, and the integral with
    // the formula in place keeps `x` as its variable: its candidates are `a`
    // and `x`, and `a` is first in sorted order.
    const ce = engineWithG();
    const integral = ce.expr([
      'Integrate',
      ['Function', ['Add', ['Evaluate', 'G'], 'a'], 'x'],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(integral.evaluate().toString()).toBe('a + 1 - cos(1)');
  });

  test('the other symbols of the formula stay candidates', () => {
    const ce = engineWithG();
    // G comes before t, and t comes before the x in the supplied formula.
    expect(ce.parse('\\int_0^1 G t').evaluate().toString()).toBe('1/2 * t');
    expect(ce.parse('\\int_0^1 \\operatorname{Evaluate}(G)t').evaluate().toString()).toBe(
      '1/2 * sin(x)'
    );
  });

  test('the canonical and the non-canonical form bind the same variable', () => {
    const ce = engineWithG();
    const canonical = ce.parse('\\int_0^1 G + x');
    const raw = ce.parse('\\int_0^1 G + x', { form: 'raw' });
    expect(canonical.freeVariables).toEqual(['x']);
    expect(raw.freeVariables).toEqual(['x']);
    expect(raw.subs({ G: 3 }).isSame(raw)).toBe(true);
    expect(raw.subs({ x: 3 }).isSame(raw)).toBe(false);
  });
});

describe('The candidates of the implicit variable', () => {
  test('a symbol that holds a formula gives the candidates of the formula', () => {
    const ce = engineWithG();
    expect(implicitVariableCandidates(ce.parse('2G'))).toEqual(['x']);
    expect(implicitVariableCandidates(ce.parse('G + t'))).toEqual(['t', 'x']);
  });

  test('a formula that reads a symbol that holds a formula', () => {
    const ce = engineWithG();
    ce.assign('K', ce.parse('G + 1'));
    expect(implicitVariableCandidates(ce.parse('K'))).toEqual(['x']);
    // `G` is read in `K` and in the expression.
    expect(implicitVariableCandidates(ce.parse('G + K'))).toEqual(['x']);
  });

  test('a symbol that holds a number stays a candidate', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 4);
    ce.assign('c', 5);
    expect(implicitVariableCandidates(ce.parse('c x'))).toEqual(['c', 'x']);
    // The formula `2c` has the candidate `c`.
    ce.assign('M', ce.parse('2c'));
    expect(implicitVariableCandidates(ce.parse('M + t'))).toEqual(['c', 't']);
  });

  // CE-2497: an integral with no limits is not an implicit form. Its
  // parameters are the unknowns of the integrand, and a symbol with an
  // assigned value is not an unknown (`docs/SCOPING-MODEL.md`).
  test('an integral with no limits takes no symbol with a value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const integral = ce.box(['Integrate', ['Power', 'x', 2]]);
    expect(integral.json).toEqual([
      'Integrate',
      ['Function', ['Block', ['Power', 'x', 2]]],
    ]);
    expect(integral.evaluate().json).toEqual(integral.json);
    // A definite integral with no written variable and a derivative take `x`.
    expect(
      ce
        .box(['Integrate', ['Power', 'x', 2], ['Limits', 'Nothing', 0, 1]])
        .evaluate().json
    ).toEqual(['Rational', 1, 3]);
    expect(ce.box(['D', ['Power', 'x', 3]]).evaluate().json).toEqual([
      'Multiply',
      3,
      ['Power', 'x', 2],
    ]);
  });

  test('a value that reaches its own symbol again ends', () => {
    const ce = new ComputeEngine();
    ce.assign('P', ce.parse('Q + 1'));
    ce.assign('Q', ce.parse('P + 1'));
    expect(implicitVariableCandidates(ce.parse('P x'))).toEqual(['P', 'x']);
    ce.assign('A', ce.parse('B'));
    ce.assign('B', ce.parse('A'));
    expect(implicitVariableCandidates(ce.parse('A x'))).toEqual(['A', 'x']);
  });

  test('a formula that many formulas read is read once', () => {
    // `K60` reads `K59` and `K58`, which read `K58` and `K57`, and so on:
    // read once for each path, the candidates would not end.
    const ce = engineWithG();
    ce.assign('K0', ce.parse('\\sin(x)'));
    ce.assign('K1', ce.parse('\\cos(t)'));
    for (let i = 2; i <= 60; i++)
      ce.assign(`K${i}`, ce.expr(['Add', `K${i - 1}`, `K${i - 2}`]));
    expect(implicitVariableCandidates(ce.expr(['Multiply', 2, 'K60']))).toEqual(
      ['t', 'x']
    );
  });

  test('without the read of the formulas, the symbol is the candidate', () => {
    const ce = engineWithG();
    expect(implicitVariableCandidatesAsWritten(ce.parse('G + t'))).toEqual([
      'G',
      't',
    ]);
  });

  test('a bare symbol with a limit that names a variable is the variable', () => {
    // G is the variable of the first limit.
    const ce = engineWithG();
    const integral = ce.expr([
      'Integrate',
      'G',
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'y', 0, 1],
    ]);
    expect(integral.evaluate().toString()).toBe('1/2');
  });
});

// A name of the formula that a calculus operator binds around every
// occurrence of the symbol is the variable of that operator, not a
// candidate of an enclosing implicit form (CE-1828).
describe('A symbol that holds a formula, read inside a calculus operator', () => {
  test('an integral of an integral with no variable written', () => {
    // The inner integral binds G and the outer integral binds y.
    const ce = engineWithG();
    const integral = ce.parse('\\int_0^1\\int_0^1 G y');
    expect(integral.json).toEqual([
      'Integrate',
      [
        'Function',
        [
          'Block',
          [
            'Integrate',
            ['Function', ['Block', ['Multiply', 'G', 'y']], 'G'],
            ['Limits', 'Nothing', 0, 1],
          ],
        ],
        'y',
      ],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(integral.evaluate().toString()).toBe('1/4');
    expect(ce.parse('\\int_0^1\\int_0^1 G y \\,dx').evaluate().toString()).toBe(
      '1/2 * y'
    );
  });

  test('the canonical and the non-canonical form bind the same variables', () => {
    const ce = engineWithG();
    const raw = ce.parse('\\int_0^1\\int_0^1 G y', { form: 'raw' });
    expect(raw.freeVariables).toEqual([]);
    expect(ce.parse('\\int_0^1\\int_0^1 G y').freeVariables).toEqual([]);
    expect(raw.subs({ y: 3 }).isSame(raw)).toBe(true);
  });

  test('the candidates of an expression with a calculus operator', () => {
    const ce = engineWithG();
    const inner = [
      'Integrate',
      ['Function', ['Multiply', 'G', 'y'], 'x'],
      ['Limits', 'Nothing', 0, 1],
    ];
    const candidates = (json: unknown, form?: 'raw') =>
      implicitVariableCandidates(
        ce.box(json as never, form === undefined ? undefined : { form })
      );
    expect(candidates(inner)).toEqual(['y']);
    expect(candidates(inner, 'raw')).toEqual(['y']);
    // The implicit variable of a raw integral, and of a limit and an
    // integral whose variable is written.
    for (const json of [
      ['Integrate', ['Multiply', 'G', 'y'], ['Limits', 'Nothing', 0, 1]],
      ['Integrate', ['Multiply', 'G', 'y'], ['Tuple', 'x', 0, 1]],
      ['Limit', ['Multiply', 'G', 'y'], 0],
      ['NIntegrate', ['Multiply', 'G', 'y'], 0, 1],
    ]) {
      expect(candidates(json)).toEqual(['y']);
      expect(candidates(json, 'raw')).toEqual(['y']);
    }
    // `G` is also read outside the integral, where its `x` is free.
    expect(candidates(['Add', 'G', inner])).toEqual(['x', 'y']);
    // A bound of a limit is outside the integral.
    expect(
      candidates(['Integrate', ['Function', 'y', 'x'], ['Limits', 'x', 0, 'G']])
    ).toEqual(['x', 'y']);
    // An integral over `y`, written as a bare symbol before
    // canonicalization, does not bind the `x` of `G`.
    expect(
      candidates(['Integrate', ['Multiply', 'G', 'y'], 'y'], 'raw')
    ).toEqual(['x', 'y']);
    // An iteration binder does not read the formula: the `x` of `G` stays
    // free in the sum (`Σ_{x=1}^{3} G` is `3sin(x)`).
    expect(
      candidates(['Sum', ['Multiply', 'G', 'y'], ['Limits', 'x', 1, 3]])
    ).toEqual(['x', 'y']);
    // The value of an indefinite integral, of `D` and of `Series` is a
    // function of their variable: the `x` of `G` stays a candidate.
    for (const json of [
      [
        'Integrate',
        ['Function', ['Multiply', 'G', 'y'], 'x'],
        ['Limits', 'Nothing', 'Nothing', 'Nothing'],
      ],
      ['Integrate', ['Multiply', 'G', 'y'], 'x'],
      ['D', ['Multiply', 'G', 'y'], 'x'],
      ['Series', ['Multiply', 'G', 'y'], 'x', 0, 2],
    ]) {
      expect(candidates(json)).toEqual(['x', 'y']);
      expect(candidates(json, 'raw')).toEqual(['x', 'y']);
    }
  });

  test('a literal with more parameters than its limits bind', () => {
    // The integral binds `x` only; the `y` of `H` stays free.
    const ce = engineWithG();
    ce.assign('H', ce.parse('\\sin(y)'));
    expect(
      implicitVariableCandidates(
        ce.box([
          'Integrate',
          ['Function', ['Multiply', 'H', 'x'], 'x', 'y'],
          ['Limits', 'x', 0, 1],
        ])
      )
    ).toEqual(['y']);
  });

  test('a limit whose variable is written after the formula', () => {
    // `Limit(G·y, y, 0)` is the limit as y → 0: the `x` of `G` is free.
    const ce = engineWithG();
    for (const json of [
      ['Limit', ['Multiply', 'G', 'y'], 'y', 0],
      ['Limit', ['Multiply', 'G', 'y'], ['To', 'y', 0]],
    ]) {
      expect(implicitVariableCandidates(ce.box(json))).toEqual(['x']);
      // The raw form binds the written variable `y` too (CE-2140).
      expect(implicitVariableCandidates(ce.box(json, { form: 'raw' }))).toEqual(
        ['x']
      );
    }
  });

  test('a chain of nested integrals is read once for each level', () => {
    // Each level reads the variables of the levels below it once. Read again
    // for each level above it, this chain of 16 took about 170 s; it takes
    // about 1 ms. The bound is a hang guard only.
    const ce = engineWithG();
    let json: unknown = ['Multiply', 'G', 'y'];
    for (let i = 0; i < 16; i++)
      json = ['Integrate', json, ['Limits', 'Nothing', 0, 1]];
    const start = Date.now();
    const raw = ce.box(json as never, { form: 'raw' });
    expect(raw.freeVariables).toEqual([]);
    expect(implicitVariableCandidates(raw)).toEqual([]);
    expect(Date.now() - start).toBeLessThan(30_000);
  }, 60_000);

  test('a one-sided limit names its variable in its literal', () => {
    // In `Limit(Function(G·y, x), z, 1)`, `z` is the point: the limit binds
    // the `x` of `G`.
    const ce = engineWithG();
    expect(
      implicitVariableCandidates(
        ce.box(['Limit', ['Function', ['Multiply', 'G', 'y'], 'x'], 'z', 1])
      )
    ).toEqual(['y', 'z']);
  });

  test('a user function with the name of a calculus operator binds nothing', () => {
    const ce = engineWithG();
    ce.declare('ND', { signature: '(any, any) -> any' });
    ce.assign('ND', ce.box(['Function', 'f', 'f', 'p']));
    expect(
      implicitVariableCandidates(
        ce.box(['ND', ['Function', ['Multiply', 'G', 'y'], 'x'], 0])
      )
    ).toEqual(['x', 'y']);
  });

  test('a limit inside an integral with no variable written', () => {
    const ce = engineWithG();
    const integral = ce.expr([
      'Integrate',
      ['Limit', ['Function', ['Multiply', 'G', 'y'], 'x'], 0],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(integral.json).toEqual([
      'Integrate',
      [
        'Function',
        [
          'Block',
          ['Limit', ['Function', ['Block', ['Multiply', 'G', 'y']], 'x'], 0],
        ],
        'G',
      ],
      ['Limits', 'Nothing', 0, 1],
    ]);
  });
});

describe('The implicit variable of an Epsil call', () => {
  test('a name that holds a formula in the engine is not the variable', () => {
    const ce = engineWithG();
    const sitesOf = (source: string) => {
      const [program] = parseEpsil(source);
      return binderSitesOf(ce, operand(program, 1)!, source);
    };
    expect(sitesOf('limit(2*G + h, 0)')).toEqual([
      { name: 'h', operands: [0] },
    ]);
    // The engine chooses `x`, which the call does not write: no site.
    expect(sitesOf('limit(2*G, 0)')).toEqual([]);
  });

  test('a name that the program binds is not read as the formula', () => {
    // `G` is the parameter of `f`, not the symbol of the engine. It is the
    // first candidate and its value is not known, so the call binds no name.
    // With the formula read, the candidates were `h` and `x`, and the site
    // was `h`.
    const ce = engineWithG();
    const source = 'function f(G) { limit(G*h, 0) }';
    const [ast] = parseEpsil(source);
    let sites: unknown;
    documentBindings(ast, source, {
      binderSites: (node, isBound, declarationOf) => {
        const result = binderSitesOf(
          ce,
          node,
          source,
          undefined,
          isBound,
          declarationOf
        );
        if ((node as { fn?: unknown[] }).fn?.[0] === 'limit') sites = result;
        return result;
      },
    });
    expect(sites).toEqual([]);
  });
});
