import { ComputeEngine } from '../../../src/compute-engine';
import { implicitVariableCandidatesAsWritten } from '../../../src/compute-engine/boxed-expression/implicit-variable-rule';
import { binderSitesOf, parseEpsil } from '../../../src/epsil';
import { documentBindings } from '../../../src/epsil/occurrences';
import { operand } from '../../../src/math-json/utils';

// The parameters of an expression that names no variable are the names written in
// it, also when a name holds a formula (`docs/SCOPING-MODEL.md`, "Operators that
// expect a function"): with G := sin(x), 2G is the function G => 2G.

function engineWithG(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('G', ce.parse('\\sin(x)'));
  return ce;
}

describe('A formula that reads a symbol that holds a formula', () => {
  test.each([
    [['ND', ['Multiply', 2, 'G'], 1], 2],
    [['NLimit', ['Add', 'G', 1], 0], 1],
    [['NIntegrate', ['Multiply', 2, 'G'], 0, 1], 1],
    [['Integrate', ['Multiply', 2, 'G'], ['Limits', 'Nothing', 0, 1]], 1],
    [['Limit', ['Add', 'G', 1], 0], 1],
    [['ND', ['Multiply', 2, ['Evaluate', 'G']], 1], 2 * Math.cos(1)],
    [['Limit', ['Divide', ['Evaluate', 'G'], 'x'], 0], 1],
    [
      [
        'Integrate',
        ['Add', ['Evaluate', 'G'], 'x'],
        ['Limits', 'Nothing', 0, 1],
      ],
      1.5 - Math.cos(1),
    ],
  ])('the value of %j', (json, expected) => {
    const ce = engineWithG();
    expect(
      ce
        .expr(json as never)
        .evaluate()
        .N().re
    ).toBeCloseTo(expected as number, 8);
  });

  test.each([
    [['D', ['Power', 'G', 2]], '(G) => 2G'],
    [['D', ['Power', ['Evaluate', 'G'], 2]], '(x) => 2sin(x) * cos(x)'],
    [['Series', ['Power', 'G', 2]], '(G) => G^2'],
    [['Integrate', ['Multiply', 2, 'G']], '(G) => G^2'],
  ])('%j is a function', (json, expected) => {
    const ce = engineWithG();
    expect(
      ce
        .expr(json as never)
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  // With `evaluate`, the names are those of the value: `sin(x) * t`.
  test.each([
    [['Limit', ['Divide', 'G', 'x'], 0]],
    [['Integrate', ['Add', 'G', 'x']]],
    [['Integrate', ['Add', 'G', 'x'], ['Limits', 'Nothing', 0, 1]]],
    [['Limit', ['Multiply', ['Evaluate', 'G'], 't'], 0]],
  ])('%j has two names: an error', (json) => {
    const ce = engineWithG();
    expect(
      ce
        .expr(json as never)
        .evaluate()
        .toString()
    ).toContain('callback-arity');
  });

  test('a formula that reads a name that holds a formula', () => {
    const ce = engineWithG();
    ce.assign('H', ce.parse('G + x'));
    for (const latex of ['H\\,dx', '\\operatorname{Evaluate}(H)'])
      expect(ce.parse(`\\int_0^1 ${latex}`).evaluate().toString()).toBe(
        '3/2 - cos(1)'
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
});

describe('The names of an expression with no variable', () => {
  // The value of a name does not change what the expression means (CE-2497).
  test('a name that has a value is a parameter', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const text = (json: unknown) =>
      ce
        .box(json as never)
        .evaluate()
        .toString();
    expect(text(['Integrate', ['Power', 'x', 2]])).toBe('(x) => 1/3 * x^3');
    expect(
      text(['Integrate', ['Power', 'x', 2], ['Limits', 'Nothing', 0, 1]])
    ).toBe('1/3');
    expect(text(['D', ['Power', 'x', 3]])).toBe('(x) => 3x^2');
  });

  test('a name that holds a formula is a name of the expression', () => {
    const ce = engineWithG();
    expect(implicitVariableCandidatesAsWritten(ce.parse('G + t'))).toEqual([
      'G',
      't',
    ]);
  });
});

describe('The implicit variable of an Epsil call', () => {
  test('a name that holds a formula in the engine is the parameter', () => {
    const ce = engineWithG();
    const sitesOf = (source: string) => {
      const [program] = parseEpsil(source);
      return binderSitesOf(ce, operand(program, 1)!, source);
    };
    expect(sitesOf('limit(2*G, 0)')).toEqual([{ name: 'G', operands: [0] }]);
    // Two names: the call is an error, and binds none.
    expect(sitesOf('limit(2*G + h, 0)')).toEqual([]);
  });

  test('a parameter of the function around the call is a name of the expression', () => {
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
